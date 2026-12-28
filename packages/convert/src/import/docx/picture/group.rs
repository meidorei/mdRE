//! A DrawingML group uses arbitrary child units, an origin, and an extent.
//! Normalize each level before composing its rotation with the next one.
use super::{MAX_DISTANCE, Node, Picture, Size, Transform, attr, child, on, tag};
use crate::model::{Group, Length};

pub(crate) struct Coordinates {
    pub(crate) group: Group,
    origin: [i32; 2],
    extent: [i32; 2],
}

fn pair(n: Node<'_, '_>, keys: [&str; 2]) -> Option<[i32; 2]> {
    let [x, y] = keys;
    Some([attr(n, x)?.parse().ok()?, attr(n, y)?.parse().ok()?])
}

fn rotation(n: Node<'_, '_>) -> Transform {
    Transform {
        rotation: attr(n, "rot")
            .and_then(|s| s.parse().ok())
            .unwrap_or_default(),
        flip_h: on(attr(n, "flipH")),
        flip_v: on(attr(n, "flipV")),
        ..Default::default()
    }
    .checked()
}

impl Coordinates {
    pub(crate) fn new(n: Node<'_, '_>, root: Node<'_, '_>, parent: Option<&Self>) -> Option<Self> {
        if tag(root) == "group" {
            let coords = |value: &str| {
                let (x, y) = value.split_once(',')?;
                Some([x.trim().parse::<i32>().ok()?, y.trim().parse::<i32>().ok()?])
            };
            let origin = attr(root, "coordorigin").map_or(Some([0, 0]), coords)?;
            let extent = coords(attr(root, "coordsize")?)?;
            if extent.iter().any(|&v| v <= 0) {
                return None;
            }
            let mut info = super::legacy(root, root);
            if let Some(p) = parent {
                p.place_legacy(root, &mut info)?;
            }
            return Some(Self {
                group: Group::from_picture(info)?,
                origin,
                extent,
            });
        }
        let xfrm = child(child(root, "grpSpPr")?, "xfrm")?;
        let mut info = super::read(n, parent);
        if parent.is_none() {
            info.transform = rotation(xfrm);
        }
        let group = Group::from_picture(info)?;
        let origin = child(xfrm, "chOff").map_or(Some([0, 0]), |c| pair(c, ["x", "y"]))?;
        let extent = pair(
            child(xfrm, "chExt").or_else(|| child(xfrm, "ext"))?,
            ["cx", "cy"],
        )?;
        if extent.iter().any(|&v| v <= 0) {
            return None;
        }
        Some(Self {
            group,
            origin,
            extent,
        })
    }

    pub(crate) fn place(&self, item: Node<'_, '_>, info: &mut Picture) -> Option<()> {
        let props = if matches!(tag(item), "wgp" | "grpSp") {
            "grpSpPr"
        } else {
            "spPr"
        };
        let xfrm = child(child(item, props)?, "xfrm")?;
        let off = pair(child(xfrm, "off")?, ["x", "y"])?;
        let dimensions = pair(child(xfrm, "ext")?, ["cx", "cy"])?;
        let tr = Transform {
            crop: info.transform.crop,
            ..rotation(xfrm)
        };
        self.position(off, dimensions, tr, info)
    }

    pub(super) fn place_legacy(&self, item: Node<'_, '_>, info: &mut Picture) -> Option<()> {
        let get = |key| super::property(item, key);
        let off = [
            get("left").unwrap_or("0").parse().ok()?,
            get("top").unwrap_or("0").parse().ok()?,
        ];
        let dimensions = [get("width")?.parse().ok()?, get("height")?.parse().ok()?];
        self.position(off, dimensions, info.transform, info)
    }

    fn position(
        &self,
        off: [i32; 2],
        dimensions: [i32; 2],
        tr: Transform,
        info: &mut Picture,
    ) -> Option<()> {
        let mut at = [0; 2];
        let mut size = [0; 2];
        for (i, factor) in [self.group.width, self.group.height]
            .into_iter()
            .enumerate()
        {
            let scale = f64::from(factor) / f64::from(self.extent[i]);
            at[i] = ((f64::from(off[i]) - f64::from(self.origin[i])) * scale).round() as i32;
            size[i] = (f64::from(dimensions[i]) * scale).round() as i32;
            if at[i].unsigned_abs() > MAX_DISTANCE as u32 || !(1..=MAX_DISTANCE).contains(&size[i])
            {
                return None;
            }
        }
        let (anchor, transform) = self.group.project(at, size, tr);
        info.size = Size {
            width: Some(Length::emu(&size[0].to_string())?),
            height: Some(Length::emu(&size[1].to_string())?),
        };
        info.anchor = Some(Box::new(anchor));
        info.transform = transform;
        info.wrap = None;
        Some(())
    }
}
