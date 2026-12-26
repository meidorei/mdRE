//! One worker per profile. Prefer the bundled dictionaries and use the
//! Windows STA only for a missing package or a legacy system-only locale.
//! All additions belong to mdRE and leave the system dictionary untouched.
use crate::desktop::{arg, lock, string};
use mdre::dictionary::{LANGUAGES, Offline};
use mdre::storage::{Result, read_json, write_json};
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        mpsc::{self, Sender, SyncSender},
    },
    thread,
    time::Duration,
};
use windows::{
    Win32::{
        Globalization::{ISpellChecker, ISpellCheckerFactory, SpellCheckerFactory},
        System::Com::*,
    },
    core::{HSTRING, PWSTR},
};

type Words = BTreeSet<String>;

fn load(dir: &Path) -> Result<Words> {
    if let Some(words) = read_json(&dir.join("custom-words.json")).map_err(|e| e.to_string())? {
        return Ok(words);
    }
    match fs::read_to_string(dir.join("Custom Dictionary.txt")) {
        Ok(data) => Ok(data
            .lines()
            .map(|line| line.trim().trim_start_matches('\u{feff}'))
            .filter(|line| !line.is_empty() && !line.starts_with("checksum_v1 = "))
            .map(str::to_owned)
            .collect()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Words::default()),
        Err(e) => Err(e.to_string()),
    }
}

#[derive(Debug)]
enum Request {
    #[cfg(test)]
    Languages,
    Suggest(String),
    Check(String),
}

struct Task {
    kind: Request,
    language: String,
    reply: SyncSender<Result<Value>>,
}

struct State {
    dir: PathBuf,
    language: String,
    enabled: bool,
    disabled: bool,
    worker: Option<Sender<Task>>,
    words: Option<Words>,
}

pub struct Spelling(Mutex<State>);

fn strings(list: &IEnumString, max: usize) -> windows::core::Result<Vec<String>> {
    let mut values = Vec::new();
    while values.len() < max {
        let mut buf = [PWSTR::null()];
        let mut count = 0;
        // SAFETY: one string is requested at a time. The COM allocator transfers
        // ownership to the caller, which frees every received string here.
        unsafe {
            list.Next(&mut buf, Some(&mut count)).ok()?;
            if count == 0 || buf[0].is_null() {
                break;
            }
            values.push(webview2_com::take_pwstr(buf[0]));
        }
    }
    Ok(values)
}

fn native(
    factory: &ISpellCheckerFactory,
    current: &mut Option<(String, ISpellChecker)>,
    task: &Task,
) -> windows::core::Result<Value> {
    // SAFETY: all checker interfaces live on this STA. Check reports UTF-16
    // offsets, which are also the units DOM Range expects in text nodes.
    unsafe {
        #[cfg(test)]
        if matches!(task.kind, Request::Languages) {
            return Ok(json!(strings(&factory.SupportedLanguages()?, 1024)?));
        }
        if !current
            .as_ref()
            .is_some_and(|(language, _)| language == &task.language)
        {
            let checker = factory.CreateSpellChecker(&HSTRING::from(&task.language))?;
            *current = Some((task.language.clone(), checker));
        }
        let checker = &current.as_ref().unwrap().1;
        let (text, suggest) = match &task.kind {
            Request::Check(text) => (text, false),
            Request::Suggest(text) => (text, true),
            #[cfg(test)]
            Request::Languages => unreachable!(),
        };
        let input = HSTRING::from(text);
        let errors = checker.Check(&input)?;
        let mut found = Vec::new();
        loop {
            let mut error = None;
            errors.Next(&mut error).ok()?;
            let Some(error) = error else { break };
            if suggest {
                return Ok(json!(strings(&checker.Suggest(&input)?, 8)?));
            }
            let start = error.StartIndex()?;
            let length = error.Length()?;
            if length > 0 {
                found.push((start, length));
            }
        }
        if suggest {
            Ok(Value::Null)
        } else {
            Ok(json!(found))
        }
    }
}

fn dictionaries() -> PathBuf {
    let bundled = crate::desktop::resources().join("resources/dictionaries");
    #[cfg(debug_assertions)]
    if !bundled.exists() && !cfg!(test) {
        return Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../temp/tauri-tools/downloads/hunspell/dictionaries");
    }
    bundled
}

fn offline(dir: &Path, current: &mut Option<Offline>, task: &Task) -> Option<Result<Value>> {
    let stem = LANGUAGES.get(task.language.as_str())?;
    if current.as_ref().is_none_or(|d| &d.stem != stem) {
        *current = None;
        if !dir.join(format!("{stem}.aff.gz")).is_file() {
            return None;
        }
        match Offline::load(dir, &task.language) {
            Ok(dictionary) => *current = Some(dictionary),
            Err(e) => return Some(Err(e)),
        }
    }
    let dictionary = current.as_ref()?;
    Some(Ok(match &task.kind {
        Request::Suggest(word) => json!(dictionary.suggestions(word)),
        Request::Check(text) => json!(dictionary.errors(text)),
        #[cfg(test)]
        Request::Languages => return None,
    }))
}

fn worker(rx: mpsc::Receiver<Task>) {
    let dir = dictionaries();
    let mut dictionary = None;
    let mut tasks = rx.into_iter().peekable();
    while let Some(task) = tasks.peek() {
        let Some(result) = offline(&dir, &mut dictionary, task) else {
            break;
        };
        let _ = task.reply.send(result);
        tasks.next();
    }
    if tasks.peek().is_none() {
        return;
    }
    // SAFETY: this fresh thread owns the COM apartment. Drop the checker and
    // factory before CoUninitialize, including when the last window closes.
    unsafe {
        if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() {
            return;
        }
        {
            let factory: windows::core::Result<ISpellCheckerFactory> =
                CoCreateInstance(&SpellCheckerFactory, None, CLSCTX_ALL);
            let mut checker = None;
            for task in tasks {
                if let Some(result) = offline(&dir, &mut dictionary, &task) {
                    let _ = task.reply.send(result);
                    continue;
                }
                let result = match &factory {
                    Ok(factory) => native(factory, &mut checker, &task).map_err(|e| e.to_string()),
                    Err(error) => Err(error.to_string()),
                };
                let _ = task.reply.send(result);
            }
        }
        CoUninitialize();
    }
}

impl State {
    fn words(&mut self) -> Result<&Words> {
        if self.words.is_none() {
            self.words = Some(load(&self.dir)?);
        }
        Ok(self.words.as_ref().unwrap())
    }
    fn edit(&mut self, word: &str, adding: bool) -> Result<Value> {
        if word.is_empty()
            || word.trim() != word
            || word.len() > 255
            || word.chars().any(char::is_control)
        {
            return Ok(json!(false));
        }
        let mut words = self.words()?.clone();
        let changed = if adding {
            words.insert(word.to_owned())
        } else {
            words.remove(word)
        };
        if !changed {
            return Ok(json!(false));
        }
        write_json(&self.dir.join("custom-words.json"), &words).map_err(|e| e.to_string())?;
        self.words = Some(words);
        Ok(json!(true))
    }
}

impl Spelling {
    pub fn new(dir: &Path, disabled: bool, prefs: &Value) -> Self {
        Self(Mutex::new(State {
            dir: dir.to_owned(),
            disabled,
            enabled: !disabled && prefs["spellcheckerEnabled"] == true,
            language: prefs["spellcheckerLanguage"]
                .as_str()
                .unwrap_or("en-US")
                .to_owned(),
            worker: None,
            words: None,
        }))
    }
    pub fn status(&self) -> Value {
        let state = lock(&self.0);
        json!({"enabled":state.enabled,"language":state.language})
    }
    fn query(&self, kind: Request) -> Result<Value> {
        let (reply, rx) = mpsc::sync_channel(1);
        {
            let mut state = lock(&self.0);
            let language = state.language.clone();
            let tx = state.worker.get_or_insert_with(|| {
                let (tx, rx) = mpsc::channel();
                thread::spawn(move || worker(rx));
                tx
            });
            tx.send(Task {
                kind,
                language,
                reply,
            })
            .map_err(|_| "Spell checker unavailable")?;
        }
        rx.recv_timeout(Duration::from_secs(60))
            .map_err(|_| "Spell checker unavailable")?
    }
    pub fn invoke(&self, channel: &str, args: &[Value]) -> Result<Value> {
        match channel {
            "mt::spellchecker-get-available-dictionaries" => {
                Ok(json!(LANGUAGES.keys().collect::<Vec<_>>()))
            }
            "mt::spellchecker-get-custom-dictionary-words" => Ok(json!(lock(&self.0).words()?)),
            "mt::spellchecker-remove-word" | "mt::spellchecker-add-word" => {
                lock(&self.0).edit(string(args, 0)?, channel.ends_with("-add-word"))
            }
            "mt::spellchecker-set-enabled" => {
                let mut state = lock(&self.0);
                state.enabled = !state.disabled && arg(args, 0) == true;
                if !state.enabled {
                    state.worker = None;
                }
                Ok(json!(state.enabled == (arg(args, 0) == true)))
            }
            "mt::spellchecker-switch-language" => {
                let language = string(args, 0)?;
                if !LANGUAGES.contains_key(language) {
                    return Err("Invalid spell checker language".into());
                }
                let mut state = lock(&self.0);
                state.language = language.to_owned();
                state.enabled = !state.disabled;
                Ok(Value::Null)
            }
            "mt::spellchecker-suggest" => {
                let word = string(args, 0)?;
                {
                    let mut state = lock(&self.0);
                    if word.is_empty()
                        || word.len() > 255
                        || !state.enabled
                        || state.words()?.contains(word)
                    {
                        return Ok(Value::Null);
                    }
                }
                self.query(Request::Suggest(word.to_owned()))
            }
            "mt::spellchecker-check" => {
                let text = string(args, 0)?;
                if text.is_empty() || !lock(&self.0).enabled {
                    return Ok(json!([]));
                }
                if text.len() > 131072 || text.contains('\0') {
                    return Err("Invalid spelling batch".into());
                }
                let mut result = self.query(Request::Check(text.to_owned()))?;
                let mut state = lock(&self.0);
                let dictionary = state.words()?;
                if !dictionary.is_empty()
                    && let Some(items) = result.as_array_mut()
                {
                    let chars: Vec<u16> = text.encode_utf16().collect();
                    items.retain(|range| {
                        let start = range[0].as_u64().unwrap_or(0) as usize;
                        let len = range[1].as_u64().unwrap_or(0) as usize;
                        chars
                            .get(start..start + len)
                            .is_some_and(|s| !dictionary.contains(&String::from_utf16_lossy(s)))
                    });
                }
                Ok(result)
            }
            _ => Err("Unknown spell checker command".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dictionary_is_independent_of_legacy_and_system_words() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("Custom Dictionary.txt");
        let contents = "mdretestingfixture\nchecksum_v1 = 4cce7ef4dbdfcb131a06886ced17a207";
        fs::write(&old, contents).unwrap();
        let checker = Spelling::new(dir.path(), false, &json!({}));
        assert_eq!(
            checker
                .invoke("mt::spellchecker-get-custom-dictionary-words", &[])
                .unwrap(),
            json!(["mdretestingfixture"])
        );
        assert_eq!(
            checker
                .invoke("mt::spellchecker-add-word", &[json!("拼写")])
                .unwrap(),
            true
        );
        assert_eq!(
            checker
                .invoke(
                    "mt::spellchecker-remove-word",
                    &[json!("mdretestingfixture")]
                )
                .unwrap(),
            true
        );
        assert_eq!(fs::read_to_string(old).unwrap(), contents);
        assert_eq!(load(dir.path()).unwrap(), Words::from(["拼写".to_owned()]));
    }
    #[test]
    fn native_dictionaries() {
        let dir = tempfile::tempdir().unwrap();
        let checker = Spelling::new(dir.path(), false, &json!({"spellcheckerEnabled":true}));
        let languages = checker.query(Request::Languages).unwrap();
        println!("Windows spelling {languages}");
        assert!(languages.is_array());
        if languages.as_array().unwrap().iter().any(|s| s == "en-US") {
            let result = checker
                .query(Request::Check("Hello mispeling".to_owned()))
                .unwrap();
            println!("Ranges {result}");
            assert!(result.as_array().unwrap().iter().any(|r| r[0] == 6));
            let text = "中文📝 mispeling";
            let offset = text
                .split_once("mispeling")
                .unwrap()
                .0
                .encode_utf16()
                .count();
            let ranges = checker.query(Request::Check(text.to_owned())).unwrap();
            assert!(
                ranges
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|r| r[0] == offset && r[1] == 9)
            );
        }
    }
}
