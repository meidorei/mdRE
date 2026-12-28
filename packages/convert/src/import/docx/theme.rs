//! Resolve theme references in the package, including the previous rPr of
//! a format revision. Carry the resolved face and RGB to other formats.
use super::{
    Archive, HashMap, Node, Relationships, Result, attr, child, children, part_of, tag, xml,
};
use crate::model::typeface::{Rgb, font_name};

#[derive(Default)]
struct Family {
    latin: Option<String>,
    east: Option<String>,
    complex: Option<String>,
    scripts: HashMap<String, String>,
}

impl Family {
    fn read(root: Node<'_, '_>) -> Self {
        let face = |n| attr(n, "typeface").and_then(font_name);
        let mut family = Self {
            latin: child(root, "latin").and_then(face),
            east: child(root, "ea").and_then(face),
            complex: child(root, "cs").and_then(face),
            ..Self::default()
        };
        for n in children(root).filter(|n| tag(*n) == "font") {
            if let Some(key) = attr(n, "script")
                && key.len() == 4
                && family.scripts.len() < 256
                && let Some(name) = face(n)
            {
                family.scripts.insert(key.to_owned(), name);
            }
        }
        family
    }
}

fn script(language: &str) -> Option<&'static str> {
    if language.len() > 48 {
        return None;
    }
    let lang = language.to_ascii_lowercase();
    Some(match lang.split('-').next()? {
        "zh" if lang
            .split('-')
            .any(|v| matches!(v, "tw" | "hk" | "mo" | "hant")) =>
        {
            "Hant"
        }
        "zh" => "Hans",
        "ja" => "Jpan",
        "ko" => "Hang",
        "ar" | "ur" | "fa" => "Arab",
        "he" => "Hebr",
        "th" => "Thai",
        "hi" | "mr" | "ne" => "Deva",
        "bn" => "Beng",
        "ta" => "Taml",
        "te" => "Telu",
        _ => return None,
    })
}

#[derive(Default)]
pub(super) struct Theme {
    major: Family,
    minor: Family,
    east: Option<&'static str>,
    complex: Option<&'static str>,
    colors: HashMap<&'static str, Rgb>,
}

// Word's settings map a logical role such as text1 to a theme swatch.
// The XML names differ between DrawingML and WordprocessingML.
const ROLES: &[(&str, &str, &str)] = &[
    ("text1", "t1", "dk1"),
    ("text2", "t2", "dk2"),
    ("background1", "bg1", "lt1"),
    ("background2", "bg2", "lt2"),
    ("dark1", "dark1", "dk1"),
    ("light1", "light1", "lt1"),
    ("dark2", "dark2", "dk2"),
    ("light2", "light2", "lt2"),
    ("accent1", "accent1", "accent1"),
    ("accent2", "accent2", "accent2"),
    ("accent3", "accent3", "accent3"),
    ("accent4", "accent4", "accent4"),
    ("accent5", "accent5", "accent5"),
    ("accent6", "accent6", "accent6"),
    ("hyperlink", "hyperlink", "hlink"),
    ("followedHyperlink", "followedHyperlink", "folHlink"),
];

impl Theme {
    pub(super) fn read(zip: &Archive, rels: &Relationships) -> Result<Self> {
        let mut theme = Self::default();
        let path = part_of(rels, "theme", "word/theme/theme1.xml");
        if zip.get(&path).is_none() {
            return Ok(theme);
        }
        let doc = xml(zip.text(&path)?)?;
        let Some(elements) = child(doc.root_element(), "themeElements") else {
            return Ok(theme);
        };
        let settings = part_of(rels, "settings", "word/settings.xml");
        let config = if zip.get(&settings).is_some() {
            Some(xml(zip.text(&settings)?)?)
        } else {
            None
        };
        let root = config.as_ref().map(|d| d.root_element());
        if let Some(lang) = root.and_then(|s| child(s, "themeFontLang")) {
            theme.east = attr(lang, "eastAsia").and_then(script);
            theme.complex = attr(lang, "bidi").and_then(script);
        }
        if let Some(fonts) = child(elements, "fontScheme") {
            theme.major = child(fonts, "majorFont")
                .map(Family::read)
                .unwrap_or_default();
            theme.minor = child(fonts, "minorFont")
                .map(Family::read)
                .unwrap_or_default();
        }
        if let Some(scheme) = child(elements, "clrScheme") {
            let mapping = root.and_then(|s| child(s, "clrSchemeMapping"));
            for &(role, key, default) in ROLES {
                let swatch = mapping
                    .and_then(|m| attr(m, key))
                    .and_then(|s| {
                        ROLES
                            .iter()
                            .find(|&&(r, _, c)| r == s || c == s)
                            .map(|&(_, _, c)| c)
                    })
                    .unwrap_or(default);
                if let Some(n) = child(scheme, swatch)
                    && let Some(raw) = child(n, "srgbClr")
                        .and_then(|p| attr(p, "val"))
                        .or_else(|| child(n, "sysClr").and_then(|p| attr(p, "lastClr")))
                    && let Some(rgb) = Rgb::hex(raw)
                {
                    theme.colors.insert(role, rgb);
                }
            }
        }
        Ok(theme)
    }

    pub(super) fn fonts(&self, props: Node<'_, '_>) -> [Option<String>; 4] {
        let Some(names) = child(props, "rFonts") else {
            return Default::default();
        };
        let lang = child(props, "lang");
        let resolve = |which: &str| {
            let (family, slot) = if let Some(k) = which.strip_prefix("major") {
                (&self.major, k)
            } else {
                (&self.minor, which.strip_prefix("minor")?)
            };
            let local = |k, default: Option<&'static str>| {
                default
                    .or_else(|| lang.and_then(|p| attr(p, k)).and_then(script))
                    .and_then(|s| family.scripts.get(s))
            };
            match slot {
                "Ascii" | "HAnsi" => family.latin.as_ref(),
                "EastAsia" => family
                    .east
                    .as_ref()
                    .or_else(|| local("eastAsia", self.east)),
                "Bidi" => family
                    .complex
                    .as_ref()
                    .or_else(|| local("bidi", self.complex)),
                _ => None,
            }
        };
        [
            ("ascii", "asciiTheme"),
            ("hAnsi", "hAnsiTheme"),
            ("eastAsia", "eastAsiaTheme"),
            ("cs", "cstheme"),
        ]
        .map(|(direct, reference)| {
            attr(names, reference)
                .or_else(|| {
                    if direct == "cs" {
                        attr(names, "csTheme")
                    } else {
                        None
                    }
                })
                .and_then(resolve)
                .cloned()
                .or_else(|| attr(names, direct).and_then(font_name))
        })
    }

    pub(super) fn color(&self, n: Node<'_, '_>, fill: bool) -> Option<Rgb> {
        let (val, theme, tint, shade) = if fill {
            ("fill", "themeFill", "themeFillTint", "themeFillShade")
        } else {
            ("val", "themeColor", "themeTint", "themeShade")
        };
        let cached = attr(n, val).and_then(Rgb::hex);
        let Some(&base) = attr(n, theme).and_then(|role| self.colors.get(role)) else {
            return cached;
        };
        let byte = |k| {
            attr(n, k)
                .filter(|s| s.len() == 2)
                .and_then(|s| u8::from_str_radix(s, 16).ok())
        };
        let Some((light, level)) = byte(tint)
            .map(|v| (true, v))
            .or_else(|| byte(shade).map(|v| (false, v)))
        else {
            return Some(base);
        };
        let computed = shade_color(base, light, level);
        // Word stores a resolved fallback whose channel rounding can vary by
        // one. Retain that result, but not a stale fallback from another theme.
        Some(
            cached
                .filter(|c| {
                    channels(*c)
                        .into_iter()
                        .zip(channels(computed))
                        .all(|(a, b)| a.abs_diff(b) <= 1)
                })
                .unwrap_or(computed),
        )
    }
}

fn channels(rgb: Rgb) -> [u8; 3] {
    let [_, r, g, b] = rgb.0.to_be_bytes();
    [r, g, b]
}

// MS-OI29500 §2.1.72: adjust HSL lightness while retaining hue and
// saturation. All three channel differences from L scale by the same
// factor, so no lossy conversion to an angle is necessary.
fn shade_color(base: Rgb, light: bool, level: u8) -> Rgb {
    let c = channels(base);
    let l = (f64::from(*c.iter().min().unwrap()) + f64::from(*c.iter().max().unwrap())) * 0.5;
    let factor = f64::from(level) / 255.0;
    let new = if light {
        255.0 - (255.0 - l) * factor
    } else {
        l * factor
    };
    let span = l.min(255.0 - l);
    let scale = if span == 0.0 {
        0.0
    } else {
        new.min(255.0 - new) / span
    };
    let [r, g, b] = c.map(|v| (new + (f64::from(v) - l) * scale + 1e-9) as u8);
    Rgb(u32::from_be_bytes([0, r, g, b]))
}
