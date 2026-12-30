//! Synchronous, import-free WebAssembly interface. Rust owns every buffer.
//! A window copies ASCII or UTF-16 into input(), then consumes the result before
//! its next call. No guest function accepts a caller-supplied pointer.
use std::cell::RefCell;

#[derive(Default)]
struct Workspace {
    text: Vec<u16>,
    ascii: Vec<u8>,
    metrics: [u32; 6],
    spans: Vec<[usize; 3]>,
    runs: Vec<[usize; 2]>,
    backticks: Vec<[usize; 4]>,
}

thread_local! {
    static WORK: RefCell<Workspace> = RefCell::default();
}

fn resize<T: Default + Clone>(buffer: &mut Vec<T>, length: usize) -> *mut u8 {
    if buffer
        .try_reserve(length.saturating_sub(buffer.len()))
        .is_err()
    {
        return std::ptr::null_mut();
    }
    buffer.resize(length, T::default());
    buffer.as_mut_ptr().cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn input(length: usize, ascii: bool) -> *mut u8 {
    if length > 8 * 1024 * 1024 {
        return std::ptr::null_mut();
    }
    WORK.with_borrow_mut(|work| {
        if ascii {
            work.text.clear();
            resize(&mut work.ascii, length)
        } else {
            work.ascii.clear();
            resize(&mut work.text, length)
        }
    })
}

fn metrics<T: Copy + Into<u16>>(text: &[T], with_key: bool) -> (super::WordCount, u64) {
    if with_key {
        super::analyze(text)
    } else {
        (super::word_count(text.iter().copied().map(Into::into)), 0)
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn measure(with_key: bool) -> *const u32 {
    WORK.with_borrow_mut(|work| {
        let (count, key) = if work.ascii.is_empty() {
            metrics(&work.text, with_key)
        } else {
            metrics(&work.ascii, with_key)
        };
        work.metrics = [
            count.word as u32,
            count.paragraph as u32,
            count.character as u32,
            count.all as u32,
            key as u32,
            (key >> 32) as u32,
        ];
        work.metrics.as_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn content_key() -> u64 {
    WORK.with_borrow(|work| {
        if work.ascii.is_empty() {
            super::content_key(&work.text)
        } else {
            super::content_key(&work.ascii)
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn fence_width(tilde: bool) -> usize {
    WORK.with_borrow(|work| {
        if work.ascii.is_empty() {
            super::fence_width(&work.text, tilde)
        } else {
            super::fence_width(&work.ascii, tilde)
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn parse_blocks(flags: u32) -> usize {
    let options = super::BlockOptions {
        front_matter: flags & 1 != 0,
        dollar_math: flags & 2 != 0,
        gfm_math: flags & 4 != 0,
        alerts: flags & 8 != 0,
        fenced_quotes: flags & 16 != 0,
        footnotes: flags & 32 != 0,
    };
    WORK.with_borrow_mut(|work| {
        let spans = if work.ascii.is_empty() {
            String::from_utf16(&work.text)
                .ok()
                .and_then(|text| super::block_spans_with_options(&text, options))
        } else {
            std::str::from_utf8(&work.ascii)
                .ok()
                .and_then(|text| super::block_spans_with_options(text, options))
        };
        work.spans = spans.unwrap_or_default();
        work.spans.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn spans() -> *const usize {
    WORK.with_borrow(|work| work.spans.as_ptr().cast())
}

#[unsafe(no_mangle)]
pub extern "C" fn scan_backticks() -> usize {
    WORK.with_borrow_mut(|work| {
        if work.ascii.is_empty() {
            super::backtick_runs(&work.text, &mut work.backticks);
        } else {
            super::backtick_runs(&work.ascii, &mut work.backticks);
        }
        work.backticks.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn backticks() -> *const usize {
    WORK.with_borrow(|work| work.backticks.as_ptr().cast())
}

#[unsafe(no_mangle)]
pub extern "C" fn scan_inline() -> i32 {
    WORK.with_borrow_mut(|work| {
        let scan = if work.ascii.is_empty() {
            super::inline_runs(&work.text, &mut work.runs)
        } else {
            super::inline_runs(&work.ascii, &mut work.runs)
        };
        match scan {
            super::InlineScan::Literal => -1,
            super::InlineScan::FullLexer => 0,
            super::InlineScan::Mixed => work.runs.len() as i32,
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn runs() -> *const usize {
    WORK.with_borrow(|work| work.runs.as_ptr().cast())
}
