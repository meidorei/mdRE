use crate::{Reader, labels};
use gpui::{
    Context, Div, MouseButton, PathBuilder, Role, Window, WindowControlArea, canvas, div, point,
    prelude::*, px, rgb,
};

#[derive(Clone, Copy)]
pub enum Action {
    New,
    Open,
    Close,
    Exit,
    Outline,
    Tabs,
}

pub fn stroke(
    side: f32,
    width: f32,
    color: u32,
    lines: &'static [&'static [(f32, f32)]],
) -> impl IntoElement {
    canvas(
        |_, _, _| (),
        move |bounds, _, window, _| {
            let mut path = PathBuilder::stroke(px(width));
            for line in lines {
                for (i, &(x, y)) in line.iter().enumerate() {
                    let pos = bounds.origin + point(px(x), px(y));
                    if i == 0 {
                        path.move_to(pos);
                    } else {
                        path.line_to(pos);
                    }
                }
            }
            if let Ok(path) = path.build() {
                window.paint_path(path, rgb(color));
            }
        },
    )
    .size(px(side))
    .flex_shrink_0()
}

fn count(value: usize) -> String {
    let mut text = value.to_string();
    for i in (1..text.len()).rev().skip(2).step_by(3) {
        text.insert(i, ',');
    }
    text
}

impl Reader {
    fn measures(&self) -> [(&'static str, usize); 4] {
        let n = self.pages[self.active].doc.count;
        [
            (labels::WORDS, n.word),
            (labels::PARAGRAPHS, n.paragraph),
            (labels::CHARACTERS, n.character),
            (labels::ALL, n.all),
        ]
    }

    pub fn titlebar(&self, window: &Window, cx: &mut Context<Self>) -> Div {
        let color = if window.is_window_active() {
            0x4d4d4d
        } else {
            0x999999
        };
        let controls = |label: &'static str, area: WindowControlArea| {
            div()
                .id(label)
                .role(Role::Button)
                .aria_label(label)
                .w(px(46.))
                .h_full()
                .flex()
                .justify_center()
                .items_center()
                .window_control_area(area)
                .hover(move |s| {
                    s.bg(rgb(if area == WindowControlArea::Close {
                        0xe44f4f
                    } else {
                        0xf0f0f0
                    }))
                })
        };
        let mut left = div()
            .absolute()
            .left(px(0.))
            .top(px(0.))
            .h_full()
            .flex()
            .pl(px(1.))
            .child(
                div()
                    .id("menu")
                    .role(Role::Button)
                    .aria_label(labels::APP_MENU)
                    .focusable()
                    .tab_stop(true)
                    .cursor_pointer()
                    .size(px(32.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(stroke(
                        14.,
                        1.1,
                        0x666666,
                        &[
                            &[(1.5, 2.5), (12.5, 2.5)],
                            &[(1.5, 7.), (12.5, 7.)],
                            &[(1.5, 11.5), (12.5, 11.5)],
                        ],
                    ))
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.menu = !this.menu;
                        this.stats = false;
                        cx.notify();
                    })),
            );
        let mut title = div()
            .h_full()
            .flex_1()
            .min_w_0()
            .flex()
            .items_center()
            .justify_center()
            .mx(px(190.))
            .text_color(rgb(color))
            .line_height(px(32.))
            .text_size(px(14.))
            .whitespace_nowrap()
            .window_control_area(WindowControlArea::Drag);
        if let Some(page) = self.pages.get(self.active) {
            let (metric, value) = self.measures()[self.metric];
            left = left.child(
                div()
                    .id("count")
                    .role(Role::Button)
                    .aria_label(labels::STATS)
                    .focusable()
                    .tab_stop(true)
                    .cursor_pointer()
                    .text_color(rgb(0x808080))
                    .text_size(px(13.))
                    .line_height(px(24.))
                    .px(px(8.))
                    .h(px(24.))
                    .child(format!("{metric}  {}", count(value)))
                    .hover(|s| s.text_color(rgb(0x21b56f)))
                    .on_hover(cx.listener(|this, hovered: &bool, _, cx| {
                        this.stats = *hovered && !this.menu;
                        cx.notify();
                    }))
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.metric = (this.metric + 1) % 4;
                        cx.notify();
                    })),
            );
            let mut crumbs = div()
                .flex()
                .items_center()
                .overflow_hidden()
                .min_w(px(0.))
                .ml(px(12.));
            if let Some(path) = &page.doc.path {
                let parents: Vec<_> = path
                    .ancestors()
                    .skip(1)
                    .filter_map(|p| p.file_name())
                    .take(3)
                    .collect();
                for dir in parents.iter().rev() {
                    crumbs = crumbs
                        .child(
                            div()
                                .min_w(px(0.))
                                .overflow_hidden()
                                .text_ellipsis_start()
                                .child(dir.to_string_lossy().into_owned()),
                        )
                        .child(stroke(
                            15.,
                            0.8,
                            color,
                            &[&[(5.5, 3.), (9.5, 7.5), (5.5, 12.)]],
                        ));
                }
            }
            title = title.child(
                crumbs.child(
                    div()
                        .min_w(px(0.))
                        .overflow_hidden()
                        .text_ellipsis_middle()
                        .child(page.doc.title.clone()),
                ),
            );
        } else {
            title = title.child("mdRE");
        }
        let mut bar = div()
            .relative()
            .flex()
            .w_full()
            .h(px(32.))
            .flex_shrink_0()
            .child(title)
            .child(left);
        if !window.is_fullscreen() {
            let max = if window.is_maximized() {
                controls(labels::RESTORE, WindowControlArea::Max).child(stroke(
                    10.,
                    1.,
                    0x111111,
                    &[
                        &[(0.5, 2.5), (7.5, 2.5), (7.5, 9.5), (0.5, 9.5), (0.5, 2.5)],
                        &[(2.5, 2.5), (2.5, 0.5), (9.5, 0.5), (9.5, 7.5), (7.5, 7.5)],
                    ],
                ))
            } else {
                controls(labels::MAXIMIZE, WindowControlArea::Max).child(stroke(
                    10.,
                    1.,
                    0x111111,
                    &[&[(0.5, 0.5), (9.5, 0.5), (9.5, 9.5), (0.5, 9.5), (0.5, 0.5)]],
                ))
            };
            bar = bar.child(
                div()
                    .absolute()
                    .right(px(0.))
                    .top(px(0.))
                    .h_full()
                    .flex()
                    .child(
                        controls(labels::MINIMIZE, WindowControlArea::Min).child(stroke(
                            10.,
                            1.,
                            0x111111,
                            &[&[(0., 5.5), (10., 5.5)]],
                        )),
                    )
                    .child(max)
                    .child(
                        controls(labels::CLOSE, WindowControlArea::Close).child(stroke(
                            10.,
                            1.,
                            0x111111,
                            &[&[(0., 0.), (10., 10.)], &[(0., 10.), (10., 0.)]],
                        )),
                    ),
            );
        }
        bar
    }

    pub fn tabs(&self, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .id("tabs")
            .w_full()
            .h(px(28.))
            .flex_shrink_0()
            .flex()
            .overflow_x_scroll()
            .bg(rgb(0xffffff))
            .shadow_sm()
            .text_size(px(12.))
            .line_height(px(26.))
            .child(
                div()
                    .flex()
                    .children(self.pages.iter().enumerate().map(|(i, p)| {
                        let mut tab = div()
                            .id(("tab", i))
                            .role(Role::Tab)
                            .cursor_pointer()
                            .flex()
                            .flex_shrink_0()
                            .items_center()
                            .justify_between()
                            .pl(px(8.))
                            .pr(px(4.))
                            .min_w(px(105.))
                            .max_w(px(220.))
                            .h(px(28.))
                            .border_b_2()
                            .border_color(rgb(if self.active == i { 0x21b56f } else { 0xffffff }))
                            .on_click(
                                cx.listener(move |this, _, window, cx| {
                                    this.activate(i, window, cx)
                                }),
                            )
                            .on_mouse_down(
                                MouseButton::Middle,
                                cx.listener(move |this, _, window, cx| this.close(i, window, cx)),
                            )
                            .child(
                                div()
                                    .min_w(px(0.))
                                    .whitespace_nowrap()
                                    .overflow_hidden()
                                    .text_ellipsis()
                                    .child(p.doc.title.clone()),
                            );
                        if self.pages.len() > 1 {
                            tab = tab.child(
                                div()
                                    .id(("close-tab", i))
                                    .role(Role::Button)
                                    .aria_label(labels::CLOSE_TAB)
                                    .ml(px(8.))
                                    .child("×")
                                    .on_click(cx.listener(move |this, _, window, cx| {
                                        cx.stop_propagation();
                                        this.close(i, window, cx);
                                    })),
                            );
                        }
                        tab
                    })),
            )
    }

    pub fn application_menu(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let commands = [
            (Action::New, labels::NEW_TAB, "Ctrl+T"),
            (Action::Open, labels::OPEN, "Ctrl+O"),
            (Action::Close, labels::CLOSE_TAB, "Ctrl+W"),
            (Action::Outline, labels::TOGGLE_OUTLINE, "Ctrl+K"),
            (Action::Tabs, labels::TOGGLE_TABS, "Ctrl+Shift+B"),
            (Action::Exit, labels::CLOSE_WINDOW, "Alt+F4"),
        ];
        div()
            .id("application-menu")
            .absolute()
            .occlude()
            .top(px(32.))
            .left(px(8.))
            .w(px(224.))
            .py(px(4.))
            .bg(rgb(0xffffff))
            .rounded_md()
            .shadow_lg()
            .border_1()
            .border_color(rgb(0xe6e6e6))
            .on_mouse_down_out(cx.listener(|this, event: &gpui::MouseDownEvent, _, cx| {
                if event.position.y >= px(32.) || event.position.x > px(33.) {
                    this.menu = false;
                    cx.notify();
                }
            }))
            .children(commands.into_iter().map(|(action, label, key)| {
                div()
                    .id(label)
                    .role(Role::Button)
                    .focusable()
                    .tab_stop(true)
                    .h(px(30.))
                    .px(px(12.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .cursor_pointer()
                    .text_size(px(13.))
                    .hover(|s| s.bg(rgb(0xf2f2f2)))
                    .focus_visible(|s| s.bg(rgb(0xf2f2f2)))
                    .child(label)
                    .child(div().text_color(rgb(0x888888)).child(key))
                    .on_click(
                        cx.listener(move |this, _, window, cx| this.perform(action, window, cx)),
                    )
            }))
    }

    pub fn statistics(&self) -> Div {
        let rows = self.measures();
        div()
            .absolute()
            .top(px(30.))
            .left(px(12.))
            .w(px(280.))
            .bg(rgb(0xffffff))
            .shadow_lg()
            .border_1()
            .border_color(rgb(0xe6e6e6))
            .rounded_md()
            .p(px(16.))
            .text_size(px(13.))
            .child(div().text_color(rgb(0x909399)).child(labels::STATS))
            .children([0, 2, 1, 3].map(|i| {
                div()
                    .flex()
                    .justify_between()
                    .child(rows[i].0)
                    .child(count(rows[i].1))
            }))
            .child(
                div()
                    .mt(px(10.))
                    .pt(px(8.))
                    .border_t_1()
                    .border_color(rgb(0xe6e6e6))
                    .child(labels::READING),
            )
    }

    pub fn empty(&self, cx: &mut Context<Self>) -> Div {
        div()
            .flex_1()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .child(labels::NO_TABS)
            .child(
                div()
                    .id("new")
                    .role(Role::Button)
                    .cursor_pointer()
                    .focusable()
                    .tab_stop(true)
                    .mt(px(20.))
                    .bg(rgb(0x21b56f))
                    .text_color(rgb(0xffffff))
                    .rounded_md()
                    .px(px(16.))
                    .py(px(4.))
                    .text_size(px(14.))
                    .child(labels::NEW_FILE)
                    .on_click(
                        cx.listener(|this, _, window, cx| this.perform(Action::New, window, cx)),
                    ),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::count;
    #[test]
    fn groups_like_zh_cn_integer_counts() {
        assert_eq!(count(98), "98");
        assert_eq!(count(10_000), "10,000");
        assert_eq!(count(1_234_567), "1,234,567");
    }
}
