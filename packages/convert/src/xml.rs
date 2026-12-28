pub use quick_xml::escape::escape;

pub const DECLARATION: &str = r#"<?xml version="1.0" encoding="UTF-8"?>"#;

pub fn timestamp() -> String {
    let now = time::OffsetDateTime::now_utc();
    let (year, month, day) = now.to_calendar_date();
    let (hour, minute, second) = now.to_hms();
    format!(
        "{year:04}-{:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z",
        month as u8
    )
}

/// The input is already UTF-8. Refuse non-XML text instead of dropping it.
pub fn valid(s: &str) -> bool {
    s.chars().all(|ch| matches!(ch, '\t' | '\n' | '\r' | ' '..='\u{d7ff}' | '\u{e000}'..='\u{fffd}' | '\u{10000}'..))
}
