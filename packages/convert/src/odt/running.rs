use super::literal;
use crate::model::{
    Block, Document,
    page::{Page, Part},
    points,
};
use std::fmt::Write;

pub(super) fn names(index: usize) -> (String, String) {
    if index == 0 {
        ("Standard".into(), "PageLayout".into())
    } else {
        (format!("Section{index}"), format!("LayoutPage{index}"))
    }
}

pub(super) fn settings(out: &mut String, doc: &Document) {
    let initial = Page::from_document(doc);
    let pages =
        std::iter::once(&initial).chain(doc.blocks.iter().filter_map(|block| match block {
            Block::Section(s) => Some(&s.page),
            _ => None,
        }));
    if initial.is_empty() && pages.clone().nth(1).is_none() {
        return;
    }
    let mut masters = String::new();
    out.push_str("<office:automatic-styles>");
    for (index, page) in pages.enumerate() {
        let (master, layout) = names(index);
        write!(out, r#"<style:page-layout style:name="{layout}">"#).unwrap();
        write!(
            masters,
            r#"<style:master-page style:name="{master}" style:page-layout-name="{layout}">"#
        )
        .unwrap();
        properties(out, &mut masters, page, index > 0);
        out.push_str("</style:page-layout>");
        masters.push_str("</style:master-page>");
    }
    out.push_str("</office:automatic-styles><office:master-styles>");
    out.push_str(&masters);
    out.push_str("</office:master-styles>");
}

fn properties(out: &mut String, masters: &mut String, page: &Page, following: bool) {
    let [w, h] = page.size.unwrap_or([12240, 15840]);
    let [t, r, b, l] = page.margins.unwrap_or([1440; 4]);
    let [head, foot] = page.distances.unwrap_or([t.min(720), b.min(720)]);
    let variants = [Some(&page.main), page.first.as_ref(), page.even.as_ref()];
    let headers = variants.iter().flatten().any(|v| !v.header.text.is_empty());
    let footers = variants.iter().flatten().any(|v| !v.footer.text.is_empty());
    let top = if headers { head } else { t };
    let bottom = if footers { foot } else { b };
    let mode = if w > h { "landscape" } else { "portrait" };
    write!(out,r#"<style:page-layout-properties fo:page-width="{}" fo:page-height="{}" style:print-orientation="{mode}" fo:margin-top="{}" fo:margin-right="{}" fo:margin-bottom="{}" fo:margin-left="{}""#,
        points(w),points(h),points(top),points(r),points(bottom),points(l)).unwrap();
    if let Some(n) = page.start.filter(|&n| n > 0) {
        write!(out, r#" style:first-page-number="{n}""#).unwrap();
    }
    if let Some(format) = page.numbering {
        write!(out, r#" style:num-format="{}""#, format.html()).unwrap();
    }
    if let Some(c) = &page.columns {
        write!(out, r#"><style:columns fo:column-count="{}""#, c.count()).unwrap();
        if c.custom_widths().is_none() {
            write!(out, r#" fo:column-gap="{}""#, points(c.gap())).unwrap();
        }
        out.push('>');
        if c.rule {
            out.push_str("<style:column-sep/>");
        }
        if let Some(items) = c.custom_widths() {
            // In ODF the relative width includes the two indents. Give
            // an odd twip to the next column so the total gap is exact.
            let mut start = 0;
            for col in items {
                let end = col.after / 2;
                write!(out, r#"<style:column style:rel-width="{}*" fo:start-indent="{}" fo:end-indent="{}"/>"#,
                    col.width+start+end,points(start),points(end)).unwrap();
                start = col.after - end;
            }
        }
        out.push_str("</style:columns></style:page-layout-properties>");
    } else {
        out.push_str("/>");
    }
    for (kind, size) in [("header", t - top), ("footer", b - bottom)] {
        if size > 0 {
            write!(out,r#"<style:{kind}-style><style:header-footer-properties style:dynamic-spacing="true" fo:min-height="{}"/></style:{kind}-style>"#,points(size)).unwrap();
        }
    }
    let out = masters;
    // An explicit empty paragraph suppresses a shared band on a cover.
    // Omitting the variant altogether would repeat the normal page text.
    for (kind, present, band) in [
        ("header", headers, Some(&page.main.header)),
        (
            "header-left",
            headers,
            page.even.as_ref().map(|v| &v.header),
        ),
        ("footer", footers, Some(&page.main.footer)),
        (
            "footer-left",
            footers,
            page.even.as_ref().map(|v| &v.footer),
        ),
        (
            "header-first",
            headers,
            page.first.as_ref().map(|v| &v.header),
        ),
        (
            "footer-first",
            footers,
            page.first.as_ref().map(|v| &v.footer),
        ),
    ] {
        let Some(band) = band else { continue };
        // An omitted band on a subsequent master page may inherit the old
        // one in Word. An explicit empty paragraph clears that link.
        if !present && !(following && matches!(kind, "header" | "footer")) {
            continue;
        }
        write!(out, "<style:{kind}><text:p").unwrap();
        if let Some(align) = band.align.value() {
            write!(out, r#" text:style-name="{align}""#).unwrap();
        }
        out.push('>');
        for part in band.parts() {
            match part {
                Part::Text(s) => literal(out, &s),
                Part::Number => out.push_str(
                    r#"<text:page-number text:select-page="current">1</text:page-number>"#,
                ),
                Part::Count => out.push_str("<text:page-count>1</text:page-count>"),
            }
        }
        write!(out, "</text:p></style:{kind}>").unwrap();
    }
}
