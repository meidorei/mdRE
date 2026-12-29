use crate::{
    Reader,
    document::{Alignment, Block, Document, Kind, Marker, Table},
    inline::Rich,
    stroke,
};
use gpui::{
    Context, Div, Entity, FontWeight, InteractiveText, ListAlignment, ListOffset, ListState,
    MouseButton, Pixels, Size, UniformListScrollHandle, Window, canvas, div, fill, list, point,
    prelude::*, px, rgb, size,
};
use std::{cell::OnceCell, collections::BTreeSet, rc::Rc};

pub struct Page {
    pub doc: Document,
    pub scroll: ListState,
    pub outline: UniformListScrollHandle,
    pub folded: BTreeSet<usize>,
    // Cached text is independent of the window size. GPUI reflows the visible rows.
    rich: Rc<Vec<OnceCell<Rich>>>,
    viewport: Option<Size<Pixels>>,
    end_requested: bool,
}

const LINE: f32 = 25.6;
const SCROLLBAR: f32 = 8.;

impl Page {
    pub fn new(doc: Document) -> Self {
        let count = doc.blocks.len();
        let scroll = ListState::new(count, ListAlignment::Top, px(320.));
        let scroll = if count <= 64 {
            scroll.measure_all()
        } else {
            scroll
        };
        Self {
            doc,
            scroll,
            outline: UniformListScrollHandle::new(),
            folded: BTreeSet::new(),
            rich: Rc::new((0..count).map(|_| OnceCell::new()).collect()),
            viewport: None,
            end_requested: false,
        }
    }

    pub fn jump(&self, row: usize) {
        self.scroll.scroll_to(ListOffset {
            item_ix: row,
            offset_in_item: px(0.),
        });
    }

    pub fn end(&mut self) {
        self.end_requested = !self.doc.blocks.is_empty();
    }

    fn layout(&mut self, viewport: Size<Pixels>, window: &mut Window, cx: &mut Context<Reader>) {
        if self.viewport == Some(viewport) {
            return;
        }
        let prev = self.viewport.replace(viewport);
        let count = self.doc.blocks.len();
        if prev.is_some_and(|old| old.height != viewport.height) && count != 0 {
            self.scroll.remeasure_items(count - 1..count);
        }
        if count <= 64 || prev.is_some_and(|old| old.width == viewport.width) {
            return;
        }
        // GPUI 0.3.0 invalidates unmeasured hints on a width change, including
        // the first layout. Seed them after that pass, retaining the same row.
        let scroll = self.scroll.clone();
        window.on_next_frame(move |window, _| {
            let anchor = scroll.logical_scroll_top();
            scroll.reset_with_uniform_height(count, px(LINE + 8.));
            scroll.scroll_to(anchor);
            window.refresh();
        });
        cx.notify();
    }
}

impl Reader {
    pub fn body(&mut self, width: Pixels, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let height = window.viewport_size().height - px(self.top());
        let page = &mut self.pages[self.active];
        page.layout(size(width, height), window, cx);
        let blocks = page.doc.blocks.clone();
        let rich = page.rich.clone();
        let scroll = page.scroll.clone();
        let tail = if std::mem::take(&mut page.end_requested) {
            // Let GPUI measure backwards from the actual last line. Subtracting
            // a viewport from estimated row heights misses it after reflow.
            let last = blocks.len() - 1;
            scroll.remeasure_items(last..last + 1);
            scroll.scroll_to_end();
            let state = scroll.clone();
            window.on_next_frame(move |window, _| {
                // Restore Muya's trailing space without moving the measured anchor.
                state.remeasure_items(last..last + 1);
                window.refresh();
            });
            px(32.)
        } else {
            window.viewport_size().height
        };
        let view = cx.entity();
        let column = list(scroll.clone(), move |i, _, _| {
            let block = &blocks[i];
            let inner = render_block(block, &rich[i], width, &view, i);
            div()
                .w_full()
                .flex()
                .justify_center()
                .pt(px(block.gap + if i == 0 { 20. } else { 0. }))
                .when(i + 1 == blocks.len(), |d| d.pb(tail))
                .child(
                    div()
                        .w_full()
                        .max_w(px(800.))
                        .pl(px(74.))
                        .pr(px(50.))
                        .child(inner),
                )
                .into_any_element()
        })
        .size_full();

        // Read the measured heights during paint, after list prepaint. Using
        // last frame's sizes made the first scrollbar blank or a frame late.
        let thumb = canvas(
            |_, _, _| (),
            move |mut bounds, _, window, _| {
                if let Some((top, height)) = thumb_bounds(&scroll) {
                    bounds.origin.y += top;
                    bounds.size.height = height;
                    window.paint_quad(fill(bounds, rgb(0xb3b3b3)));
                }
            },
        )
        .size_full();
        let track = div()
            .relative()
            .h_full()
            .w(px(SCROLLBAR))
            .flex_shrink_0()
            .bg(rgb(0xf5f5f5))
            .child(thumb)
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, event: &gpui::MouseDownEvent, _, cx| {
                    this.begin_scroll(event.position.y);
                    cx.notify();
                }),
            );
        div()
            .flex()
            .flex_1()
            .min_w_0()
            .h_full()
            .overflow_hidden()
            .child(div().flex_1().h_full().min_w_0().child(column))
            .child(track)
    }

    pub fn begin_scroll(&mut self, mouse_y: Pixels) {
        let Some(page) = self.pages.get(self.active) else {
            return;
        };
        let state = &page.scroll;
        let view = state.viewport_bounds();
        let h = view.size.height;
        let Some((top, thumb)) = thumb_bounds(state) else {
            return;
        };
        let offset = mouse_y - view.top() - top;
        if offset < px(0.) || offset > thumb {
            state.scroll_by(if offset < px(0.) { -h * 0.9 } else { h * 0.9 });
        } else {
            state.scrollbar_drag_started();
            self.drag_scroll = Some((offset, h - thumb));
        }
    }

    pub fn drag_to(&self, y: Pixels) {
        let (Some((offset, range)), Some(page)) = (self.drag_scroll, self.pages.get(self.active))
        else {
            return;
        };
        if range <= px(0.) {
            return;
        }
        let state = &page.scroll;
        let fraction = ((y - state.viewport_bounds().top() - offset) / range).clamp(0., 1.);
        state.set_offset_from_scrollbar(point(
            px(0.),
            -state.max_offset_for_scrollbar().y * fraction,
        ));
    }
}

fn thumb_bounds(state: &ListState) -> Option<(Pixels, Pixels)> {
    let view = state.viewport_bounds().size.height;
    let max = state.max_offset_for_scrollbar().y;
    if max <= px(0.) || view <= px(0.) {
        return None;
    }
    let height = (view * (view / (view + max))).max(px(24.)).min(view);
    let fraction = (-state.scroll_px_offset_for_scrollbar().y / max).clamp(0., 1.);
    Some(((view - height) * fraction, height))
}

fn render_block(
    block: &Block,
    rich: &OnceCell<Rich>,
    width: Pixels,
    view: &Entity<Reader>,
    index: usize,
) -> Div {
    let normal = div().w_full().text_size(px(16.)).line_height(px(LINE));
    let content = || {
        let rich = rich.get_or_init(|| Rich::new(&block.text));
        if rich.anchors.is_empty() {
            return rich.styled().into_any_element();
        }
        let (ranges, fragments): (Vec<_>, Vec<_>) = rich.anchors.iter().cloned().unzip();
        let view = view.clone();
        InteractiveText::new(("anchor", index), rich.styled())
            .on_click(ranges, move |ix, window, cx| {
                view.update(cx, |this, cx| {
                    if let Some(page) = this.pages.get(this.active)
                        && let Some(row) = page.doc.resolve_anchor(&fragments[ix])
                    {
                        page.jump(row);
                        window.focus(&this.focus, cx);
                        cx.notify();
                    }
                });
            })
            .into_any_element()
    };
    match &block.kind {
        Kind::Heading(level) => {
            let font = [30., 24., 20., 18., 16., 16.][level - 1];
            normal
                .font_weight(FontWeight::BOLD)
                .text_size(px(font))
                .line_height(px(font * 1.4))
                .text_color(rgb(0x333333))
                .child(content())
        }
        Kind::Paragraph => normal.child(content()),
        Kind::Literal => normal.child(block.text.clone()),
        Kind::Quote => normal
            .ml(px(16.))
            .pl(px(14.))
            .border_l_2()
            .border_color(rgb(0x21b56f))
            .text_color(rgb(0x808080))
            .child(content()),
        Kind::Rule => normal.h(px(1.)).bg(rgb(0xe6e6e6)),
        Kind::Code => normal
            .font_family("DejaVu Sans Mono")
            .text_size(px(14.))
            .line_height(px(22.))
            .p(px(12.))
            .bg(rgb(0xf7f7f7))
            .rounded_sm()
            .child(block.text.clone()),
        Kind::Item(marker) => {
            let prefix = div()
                .w(px(30.))
                .h(px(LINE))
                .flex_shrink_0()
                .flex()
                .items_center()
                .justify_center();
            let prefix = match marker {
                Marker::Task(on) => prefix.child(
                    div()
                        .size(px(18.))
                        .rounded_full()
                        .border_2()
                        .border_color(rgb(if *on { 0x21b56f } else { 0x808080 }))
                        .when(*on, |d| {
                            d.bg(rgb(0x21b56f)).child(stroke(
                                14.,
                                2.,
                                0xffffff,
                                &[&[(2., 7.), (5.5, 10.5), (13., 3.)]],
                            ))
                        }),
                ),
                Marker::Bullet => prefix.child("•"),
                Marker::Number(num) => prefix.child(num.clone()),
            };
            normal.flex().items_start().child(prefix).child(
                div()
                    .min_w_0()
                    .flex_1()
                    .when(matches!(marker, Marker::Task(true)), |d| {
                        d.text_color(rgb(0x808080))
                    })
                    .child(content()),
            )
        }
        Kind::Table(table) => render_table(table, (width - px(SCROLLBAR)).min(px(800.)) - px(124.)),
    }
}

fn render_table(table: &Table, available: Pixels) -> Div {
    let mut widths = vec![px(0.); table.align.len()];
    for row in &table.rows {
        for (width, cell) in widths.iter_mut().zip(row) {
            let ems = cell
                .chars()
                .map(|c| if c.is_ascii() { 0.53 } else { 1. })
                .sum::<f32>();
            *width = (*width).max(px(26. + ems * 16.));
        }
    }
    let total: Pixels = widths.iter().copied().sum();
    let scale = (available / total).min(1.);
    let mut result = div()
        .flex()
        .flex_col()
        .w(total * scale)
        .border_t_1()
        .border_l_1()
        .border_color(rgb(0xe5e5e5));
    for (i, row) in table.rows.iter().enumerate() {
        let mut line = div().flex().w_full().items_stretch();
        for (j, cell) in row.iter().enumerate() {
            let col = div()
                .w(widths[j] * scale)
                .min_w_0()
                .px(px((12. * scale).max(1.)))
                .py(px(6.))
                .line_height(px(LINE))
                .border_r_1()
                .border_b_1()
                .border_color(rgb(0xe5e5e5))
                .when(i == 0, |d| d.font_weight(FontWeight::BOLD));
            let col = match table.align[j] {
                Alignment::Left => col,
                Alignment::Right => col.text_right(),
                Alignment::Center => col.text_center(),
            };
            line = line.child(col.child(Rich::new(cell).styled()));
        }
        result = result.child(line);
    }
    result
}
