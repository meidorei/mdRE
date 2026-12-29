//! ODF has its own position references. Keep the visible geometry native;
//! only flags without a corresponding ODF 1.3 property use an extension.
use super::{Asset, Writer};
use crate::model::{
    Picture,
    anchor::{self, Anchor, Axis, Flow, Position, Transform},
};
use std::fmt::Write;

/// Keep a normal, editable ODF table. Its native width and alignment
/// work even if a reader discards the optional positioning attributes.
pub(super) fn table_style(out: &mut String, id: usize, p: &crate::model::TablePosition) -> String {
    let align = match p.x.position {
        Position::Align("right") => "right",
        Position::Align("center") => "center",
        _ => "left",
    };
    let gaps = p.margins.map(anchor::points).join(" ");
    write!(out,r#"<style:style style:name="Placed{id}" style:family="table"><style:table-properties table:align="{align}" xmlns:mdre="urn:mdre:document:1.0" mdre:anchor-x="{}" mdre:anchor-y="{}" mdre:wrap-distance="{gaps}" mdre:allow-overlap="{}""#,p.x.value(),p.y.value(),p.overlap).unwrap();
    if let Some(width) = p.width {
        write!(out, r#" style:width="{}pt""#, width as f64 / 20.).unwrap();
    }
    out.push_str("/></style:style>");
    format!(r#" table:style-name="Placed{id}""#)
}

fn reference(axis: Axis) -> &'static str {
    match axis.from {
        "page" => "page",
        "margin" => "page-content",
        "character" => "char",
        "line" => "line",
        "leftMargin" | "insideMargin" => "page-start-margin",
        "rightMargin" | "outsideMargin" => "page-end-margin",
        "topMargin" | "bottomMargin" => "page",
        _ => "paragraph",
    }
}
fn position(axis: Axis, horizontal: bool) -> &'static str {
    match axis.position {
        Position::Align("center") if !horizontal => "middle",
        Position::Align("inside") if !horizontal => "top",
        Position::Align("outside") if !horizontal => "bottom",
        Position::Align(v) => v,
        _ if horizontal => "from-left",
        _ => "from-top",
    }
}

fn properties(out: &mut String, a: &Anchor) {
    let wrap = match a.flow {
        Flow::None => "run-through",
        Flow::TopBottom => "none",
        _ => match a.side {
            "left" => "left",
            "right" => "right",
            "largest" => "biggest",
            _ => "parallel",
        },
    };
    write!(out,r#" style:wrap="{wrap}" style:horizontal-pos="{}" style:horizontal-rel="{}" style:vertical-pos="{}" style:vertical-rel="{}""#,position(a.x,true),reference(a.x),position(a.y,false),reference(a.y)).unwrap();
    if a.flow == Flow::None || a.behind {
        let layer = if a.behind { "background" } else { "foreground" };
        write!(out, r#" style:run-through="{layer}""#).unwrap();
    }
    if a.flow.contour() {
        let mode = if a.flow == Flow::Through {
            "full"
        } else {
            "outside"
        };
        write!(
            out,
            r#" style:wrap-contour="true" style:wrap-contour-mode="{mode}""#
        )
        .unwrap();
    }
    for (side, gap) in ["top", "right", "bottom", "left"].iter().zip(a.margins) {
        write!(out, r#" fo:margin-{side}="{}""#, anchor::points(gap)).unwrap();
    }
    write!(
        out,
        r#" style:flow-with-text="{}" mdre:allow-overlap="{}" mdre:anchor-lock="{}""#,
        a.in_cell, a.overlap, a.locked
    )
    .unwrap();
    a.relative.attrs(out, "mdre:");
    if matches!(a.x.from, "insideMargin" | "outsideMargin") {
        write!(out, r#" mdre:horizontal-ref="{}""#, a.x.from).unwrap();
    }
    if a.y.from.ends_with("Margin") {
        write!(out, r#" mdre:vertical-ref="{}""#, a.y.from).unwrap();
    }
    if let Position::Align(v @ ("inside" | "outside")) = a.y.position {
        write!(out, r#" mdre:vertical-align="{v}""#).unwrap();
    }
    if a.effect != [0; 4] {
        write!(
            out,
            r#" mdre:effect-extent="{}""#,
            a.effect.map(anchor::points).join(" ")
        )
        .unwrap();
    }
}

fn clip(out: &mut String, tr: Transform, image: &Asset) {
    if tr.flip_h || tr.flip_v {
        let mirror = if !tr.flip_h {
            "vertical"
        } else if !tr.flip_v {
            "horizontal"
        } else {
            "vertical horizontal"
        };
        write!(out, r#" style:mirror="{mirror}""#).unwrap();
    }
    if tr.crop != [0; 4] {
        let [t, r, b, l] = tr.crop;
        let pt = |n, size| f64::from(n) * f64::from(size) * 0.75 / 100000.;
        write!(
            out,
            r#" fo:clip="rect({:.6}pt, {:.6}pt, {:.6}pt, {:.6}pt)""#,
            pt(t, image.height),
            pt(r, image.width),
            pt(b, image.height),
            pt(l, image.width)
        )
        .unwrap();
    }
}

impl Writer<'_> {
    fn graphic_style(&mut self, props: String) {
        if !props.is_empty() {
            let next = self.wraps.len() + 1;
            let id = *self.wraps.entry(props).or_insert_with_key(|attributes|{
                write!(self.automatic,r#"<style:style style:name="Float{next}" style:family="graphic"><style:graphic-properties xmlns:mdre="urn:mdre:document:1.0"{attributes}/></style:style>"#).unwrap();
                next
            });
            write!(self.out, r#" draw:style-name="Float{id}""#).unwrap();
        }
    }

    pub(super) fn group(&mut self, group: &crate::model::Group, members: &[crate::model::Run]) {
        let mut props = String::new();
        let anchor = &group.anchor;
        properties(&mut props, anchor);
        self.out.push_str("<draw:g");
        self.graphic_style(props);
        let nested = self.in_group;
        if !nested {
            write!(
                self.out,
                r#" draw:z-index="{}" text:anchor-type="paragraph""#,
                anchor.layer
            )
            .unwrap();
        }
        // An ODF group positions its members directly. Keep the unrotated
        // parent bounds for independent resizing and a later Word export.
        let tr = group.transform;
        write!(self.out,r#" xmlns:mdre="urn:mdre:document:1.0" mdre:group-x="{}" mdre:group-y="{}" mdre:group-width="{}" mdre:group-height="{}" mdre:group-rotation="{}" mdre:group-flip-h="{}" mdre:group-flip-v="{}""#,
               anchor::points(anchor.x.offset()),anchor::points(anchor.y.offset()),
               anchor::points(group.width),anchor::points(group.height),tr.rotation,tr.flip_h,tr.flip_v).unwrap();
        if anchor.flow.contour() && !anchor.polygon.is_empty() {
            write!(
                self.out,
                r#" mdre:edited="{}" mdre:polygon=""#,
                anchor.edited
            )
            .unwrap();
            for (i, (x, y)) in anchor.polygon.iter().enumerate() {
                if i > 0 {
                    self.out.push(' ');
                }
                write!(self.out, "{x},{y}").unwrap();
            }
            self.out.push('"');
        }
        self.out.push('>');
        if !group.alt.is_empty() {
            write!(
                self.out,
                "<svg:desc>{}</svg:desc>",
                super::escape(&group.alt)
            )
            .unwrap();
        }
        self.in_group = true;
        self.inline(members);
        self.in_group = nested;
        self.out.push_str("</draw:g>");
    }

    fn start_frame(
        &mut self,
        props: String,
        anchor: Option<&Anchor>,
        rotation: i32,
        w: f64,
        h: f64,
    ) {
        self.out.push_str("<draw:frame");
        self.graphic_style(props);
        let out = &mut self.out;
        let (x, y) = if let Some(a) = anchor {
            if !self.in_group {
                write!(
                    out,
                    r#" draw:z-index="{}" text:anchor-type="paragraph""#,
                    a.layer
                )
                .unwrap();
            }
            (a.x.offset(), a.y.offset())
        } else {
            out.push_str(r#" text:anchor-type="as-char""#);
            (0, 0)
        };
        if rotation != 0 {
            // Rotate about the picture centre, not its upper-left corner.
            let angle = -(f64::from(rotation) / 60000.).to_radians();
            let (u, v) = (w / 2., h / 2.);
            let dx = u + f64::from(x) / 12700.;
            let dy = v + f64::from(y) / 12700.;
            write!(out,r#" draw:transform="translate(-{u:.6}pt -{v:.6}pt) rotate({angle:.10}) translate({dx:.6}pt {dy:.6}pt)""#).unwrap();
        } else if anchor.is_some() {
            write!(
                out,
                r#" svg:x="{}" svg:y="{}""#,
                anchor::points(x),
                anchor::points(y)
            )
            .unwrap();
        }
        let (width, height) = if anchor.is_some() {
            (format!("{w:.6}"), format!("{h:.6}"))
        } else {
            (format!("{w:.2}"), format!("{h:.2}"))
        };
        write!(out, r#" svg:width="{width}pt" svg:height="{height}pt">"#).unwrap();
    }

    pub(super) fn textbox(&mut self, frame: &crate::model::TextBox, line: &[crate::model::Run]) {
        use crate::model::Run;
        let mut props = String::new();
        properties(&mut props, &frame.anchor);
        for (edge, v) in ["top", "right", "bottom", "left"]
            .into_iter()
            .zip(frame.padding)
        {
            write!(props, r#" fo:padding-{edge}="{}""#, anchor::points(v)).unwrap();
        }
        let line_color = frame
            .border
            .map(|(w, c)| format!("{} solid #{c}", anchor::points(w)))
            .unwrap_or_else(|| "none".into());
        let fill = frame
            .fill
            .map(|v| format!("#{v}"))
            .unwrap_or_else(|| "transparent".into());
        // Word uses draw:stroke/fill when reading an ODF graphic even
        // though it also emits the FO equivalents for a text frame.
        if let Some((w, c)) = frame.border {
            write!(
                props,
                r##" draw:stroke="solid" svg:stroke-width="{}" svg:stroke-color="#{c}""##,
                anchor::points(w)
            )
            .unwrap();
        } else {
            props.push_str(r#" draw:stroke="none""#);
        }
        if frame.fill.is_some() {
            write!(props, r#" draw:fill="solid" draw:fill-color="{fill}""#).unwrap();
        } else {
            props.push_str(r#" draw:fill="none""#);
        }
        write!(props,r#" fo:border="{line_color}" fo:background-color="{fill}" draw:auto-grow-height="false" draw:auto-grow-width="false" draw:textarea-vertical-align="top" fo:wrap-option="wrap""#).unwrap();
        let pt = |v| f64::from(v) / 12700.;
        self.start_frame(
            props,
            Some(&frame.anchor),
            frame.rotation,
            pt(frame.width),
            pt(frame.height),
        );
        self.out.push_str("<draw:text-box>");
        for p in line.split(|r| matches!(r, Run::Break)) {
            self.out.push_str("<text:p>");
            self.inline(p);
            self.out.push_str("</text:p>");
        }
        self.out.push_str("</draw:text-box>");
        if !frame.alt.is_empty() {
            write!(
                self.out,
                "<svg:desc>{}</svg:desc>",
                crate::xml::escape(&frame.alt)
            )
            .unwrap();
        }
        self.out.push_str("</draw:frame>");
    }

    pub(super) fn image(&mut self, index: usize, info: &Picture) {
        let asset = &self.assets[index];
        let (w, h) = info.dimensions(asset.width, asset.height, self.area);
        let fallback = info.wrapping(self.area, self.in_note).map(Anchor::simple);
        let anchor = info
            .anchor
            .as_deref()
            .filter(|_| !self.in_note)
            .or(fallback.as_ref());
        let mut props = String::new();
        if let Some(a) = anchor {
            properties(&mut props, a);
        }
        clip(&mut props, info.transform, asset);
        self.start_frame(props, anchor, info.transform.rotation, w, h);
        let out = &mut self.out;
        write!(out,r#"<draw:image xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" xlink:href="Pictures/{}"/>"#,asset.name).unwrap();
        if let Some(a) = anchor.filter(|a| a.flow.contour() && !a.polygon.is_empty()) {
            write!(out,r#"<draw:contour-polygon draw:recreate-on-edit="{}" svg:width="{w:.6}pt" svg:height="{h:.6}pt" svg:viewBox="0 0 21600 21600" draw:points=""#,!a.edited).unwrap();
            for (i, (x, y)) in a.polygon.iter().enumerate() {
                if i > 0 {
                    out.push(' ')
                }
                write!(out, "{x},{y}").unwrap();
            }
            out.push_str("\"/>");
        }
        let title = if info.title.is_empty() {
            &info.alt
        } else {
            &info.title
        };
        write!(
            out,
            "<svg:title>{}</svg:title><svg:desc>{}</svg:desc>",
            super::escape(title),
            super::escape(&info.alt)
        )
        .unwrap();
        out.push_str("</draw:frame>");
    }
}
