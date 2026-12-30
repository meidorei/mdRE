use super::{
    Host, PUBLIC, VERSION, apply, cleanup,
    feed::{self, Envelope, REPO, Release},
    lock,
};
use mdre::storage::{Result, write_json};
use reqwest::{
    StatusCode,
    blocking::Client,
    header::{CONTENT_RANGE, RANGE},
    redirect::Policy,
};
use serde::de::DeserializeOwned;
use std::{
    fs::{self, File},
    io::{Read, Seek, Write},
    path::Path,
    thread,
    time::Duration,
};
use uuid::Uuid;
use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};

fn file_error(step: &str) -> impl FnOnce(std::io::Error) -> String + '_ {
    move |e| format!("{step}: {e}")
}

fn unmetered() -> bool {
    NetworkInformation::GetInternetConnectionProfile()
        .and_then(|p| p.GetConnectionCost())
        .is_ok_and(|c| {
            c.NetworkCostType()
                .is_ok_and(|v| v == NetworkCostType::Unrestricted)
                && !c.Roaming().unwrap_or(true)
        })
}

// A resumed response must start at the next byte indicated by the write
// cursor and describe the signed installer size. A server may instead send
// the whole file (200), in which case the previous prefix is discarded.
fn valid_range(value: Option<&str>, offset: u64, size: u64) -> bool {
    let Some((range, total)) = value
        .and_then(|v| v.strip_prefix("bytes "))
        .and_then(|v| v.split_once('/'))
    else {
        return false;
    };
    let Some((start, end)) = range.split_once('-') else {
        return false;
    };
    start.parse::<u64>() == Ok(offset)
        && total.parse::<u64>() == Ok(size)
        && end
            .parse::<u64>()
            .is_ok_and(|n| (offset..size).contains(&n))
}

fn client() -> Result<Client> {
    Client::builder()
        .user_agent(format!("mdRE/{VERSION}"))
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .redirect(Policy::custom(|attempt| {
            let host = attempt.url().host_str().unwrap_or_default();
            if attempt.previous().len() < 6
                && attempt.url().scheme() == "https"
                && (host == "github.com" || host.ends_with(".githubusercontent.com"))
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| "network".into())
}

fn json<T: DeserializeOwned>(client: &Client, url: String) -> Result<Option<T>> {
    let res = client.get(url).send().map_err(|_| "network")?;
    if res.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if res.status() != StatusCode::OK {
        return Err("network".into());
    }
    let mut bytes = Vec::new();
    res.take(256 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "network")?;
    if bytes.len() > 256 * 1024 {
        return Err("manifest".into());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| "manifest".into())
}

// An unsigned GitHub tag is only a notification. It never supplies a URL or executable.
fn latest_tag(client: &Client) -> Result<Option<String>> {
    #[derive(serde::Deserialize)]
    struct Tag {
        tag_name: String,
    }
    let tag: Option<Tag> = json(
        client,
        format!("https://api.github.com/repos/{REPO}/releases/latest"),
    )?;
    Ok(tag.map(|t| t.tag_name.trim_start_matches('v').to_owned()))
}

impl Host {
    pub(super) fn fetch_update(&self, background: bool, download: bool) -> Result<&'static str> {
        let client = client()?;
        let updates = &self.updates;
        let envelope: Option<Envelope> = if updates.root.is_some() && !PUBLIC.trim().is_empty() {
            json(
                &client,
                format!("https://github.com/{REPO}/releases/latest/download/latest.json"),
            )?
        } else {
            None
        };
        let Some(envelope) = envelope else {
            if let Some(v) = latest_tag(&client)?
                && feed::newer(&v, VERSION)?
            {
                lock(&updates.state).version = Some(v);
                return Ok("manual");
            }
            return Ok("current");
        };
        let info = envelope.verify(PUBLIC)?;
        if !feed::newer(&info.version, VERSION)? {
            return Ok("current");
        }
        lock(&updates.state).version = Some(info.version.clone());
        if !download
            || (background && (!unmetered() || !lock(&updates.state).preferences.automatic))
        {
            return Ok("available");
        }
        let id = Uuid::new_v4();
        let stage = updates
            .root
            .as_ref()
            .ok_or("target")?
            .join(apply::stage_name(id));
        fs::create_dir(&stage).map_err(file_error("create update directory"))?;
        updates.log(format_args!("download {id} v{} setup.exe", info.version));
        let downloaded = (|| {
            let mut state = lock(&updates.state);
            updates.save(&mut state, |p| p.pending = Some(id.to_string()))?;
            state.phase = "downloading";
            drop(state);
            self.notify_update();
            self.download(&client, &info, &stage.join("setup.exe"), background)?;
            write_json(&stage.join("ready.json"), &envelope).map_err(file_error("write ready.json"))
        })();
        if let Err(e) = downloaded {
            cleanup(&stage);
            return Err(e);
        }
        updates.log(format_args!("verified {id} v{} setup.exe", info.version));
        let mut state = lock(&updates.state);
        state.ready = Some((id, envelope));
        state.prompted = false;
        Ok("ready")
    }

    fn download(
        &self,
        client: &Client,
        info: &Release,
        path: &Path,
        background: bool,
    ) -> Result<()> {
        let mut file = File::create_new(path).map_err(file_error("create setup.exe"))?;
        let mut offset = 0u64;
        let mut buf = vec![0; 128 * 1024];
        for attempt in 0..3 {
            if attempt > 0 {
                thread::sleep(Duration::from_secs(attempt));
            }
            if background && (!lock(&self.updates.state).preferences.automatic || !unmetered()) {
                return Err("paused".into());
            }
            let mut request = client.get(info.url()).timeout(Duration::from_secs(900));
            if offset > 0 {
                request = request.header(RANGE, format!("bytes={offset}-"));
            }
            let Ok(mut res) = request.send() else {
                continue;
            };
            let retry = match res.status() {
                StatusCode::OK => false,
                StatusCode::RANGE_NOT_SATISFIABLE => true,
                StatusCode::PARTIAL_CONTENT => {
                    let range = res
                        .headers()
                        .get(CONTENT_RANGE)
                        .and_then(|v| v.to_str().ok());
                    !valid_range(range, offset, info.size)
                }
                _ => continue,
            };
            if retry || (res.status() == StatusCode::OK && offset > 0) {
                file.set_len(0)
                    .and_then(|_| file.rewind())
                    .map_err(file_error("reset setup.exe"))?;
                offset = 0;
                if retry {
                    continue;
                }
            }
            while let Ok(n) = res.read(&mut buf) {
                if n == 0 {
                    break;
                }
                offset += n as u64;
                if offset > info.size {
                    return Err("setup.exe size mismatch".into());
                }
                file.write_all(&buf[..n])
                    .map_err(file_error("write setup.exe"))?;
                let mut state = lock(&self.updates.state);
                let percent = 100 * offset / info.size;
                if background && !state.preferences.automatic {
                    return Err("paused".into());
                }
                if state.progress != percent {
                    state.progress = percent;
                    drop(state);
                    self.notify_update();
                    if background && percent.is_multiple_of(5) && !unmetered() {
                        return Err("paused".into());
                    }
                }
            }
            if offset == info.size {
                file.sync_all().map_err(file_error("sync setup.exe"))?;
                drop(file);
                if feed::hash(File::open(path).map_err(file_error("open setup.exe"))?)
                    .map_err(file_error("hash setup.exe"))?
                    != info.sha256
                {
                    return Err("setup.exe SHA-256 mismatch".into());
                }
                return Ok(());
            }
        }
        Err("network".into())
    }
}

#[cfg(test)]
mod tests {
    use super::valid_range;

    #[test]
    fn resumes_only_at_the_requested_offset_for_the_signed_size() {
        assert!(valid_range(Some("bytes 7-9/10"), 7, 10));
        assert!(valid_range(Some("bytes 0-4/10"), 0, 10));
        for header in [
            None,
            Some("bytes 0-9/10"),
            Some("bytes 7-9/11"),
            Some("bytes 7-10/10"),
            Some("bytes 7-6/10"),
            Some("bytes */10"),
            Some("garbage"),
        ] {
            assert!(!valid_range(header, 7, 10));
        }
    }
}
