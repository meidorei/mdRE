use super::{Export, Format, options, readers::package, unpack};
use crate::{import, import_with_review};
mod characters;

#[test]
fn word_character_styles_apply_to_runs_headers_notes_and_review_text() {
    let doc = package(&[
        (
            "word/styles.xml",
            r#"<styles>
            <style styleId="Secret"><rPr><vanish/></rPr></style>
            <style styleId="Private"><basedOn val="Secret"/></style>
            <style styleId="Note"><rPr><b/><i/></rPr></style>
            <style styleId="Custom"><basedOn val="Note"/><rPr><i val="false"/></rPr></style>
            <style styleId="Loop"><basedOn val="Loop"/></style>
        </styles>"#,
        ),
        (
            "word/document.xml",
            r#"<document><body>
            <p><r><rPr><rStyle val="Private"/></rPr><t>隐藏正文</t><footnoteReference id="7"/></r>
               <r><rPr><rStyle val="Custom"/></rPr><t>分</t></r><proofErr/>
               <r><rPr><rStyle val="Custom"/></rPr><t>段</t></r>
               <r><rPr><rStyle val="Custom"/><b val="off"/></rPr><t>正常</t></r>
               <r><rPr><rStyle val="Private"/><vanish val="0"/></rPr><t>可见</t></r>
               <r><rPr><rStyle val="Loop"/></rPr><t>循环</t></r>
               <r><commentReference id="8"/></r>
            </p>
            <p><pPr><pStyle val="Private"/></pPr><r><t>隐藏段落</t></r></p>
            <p><pPr><pStyle val="SourceCode"/></pPr><r><rPr><rStyle val="Private"/></rPr><t>隐藏代码</t></r><r><t>ok</t></r></p>
            <sectPr><headerReference type="default" id="h"/></sectPr>
        </body></document>"#,
        ),
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships><Relationship Id="h" Type="urn:test/header" Target="header.xml"/></Relationships>"#,
        ),
        (
            "word/header.xml",
            r#"<hdr><p><r><rPr><rStyle val="Private"/></rPr><t>隐藏页眉</t></r><r><t>页眉</t></r></p></hdr>"#,
        ),
        (
            "word/comments.xml",
            r#"<comments><comment id="8"><p><r><rPr><rStyle val="Private"/></rPr><t>隐藏批注</t></r><r><t>可见批注</t></r></p></comment></comments>"#,
        ),
        (
            "word/footnotes.xml",
            r#"<footnotes><footnote id="7"><p><r><t>隐藏脚注</t></r></p></footnote></footnotes>"#,
        ),
    ]);
    let final_text = import("docx", &doc).unwrap();
    let reviewed = import_with_review("docx", &doc).unwrap();
    for text in [&final_text, &reviewed] {
        assert!(text.contains("**分段**正常可见循环"), "{text}");
        assert!(text.contains("页眉") && text.contains("\nok\n"), "{text}");
        assert!(!text.contains("隐藏") && !text.contains("[^7]"), "{text}");
    }
    assert!(!final_text.contains("批注") && reviewed.contains("可见批注"));
}

#[test]
fn word_emphasis_rejoins_related_runs_without_exposing_raw_stars() {
    let doc = package(&[(
        "word/document.xml",
        r#"<document><body>
            <p><r><t>前</t></r><r><rPr><b/></rPr><t>「开发 </t></r>
            <r><rPr><b/><i/></rPr><t>经</t></r><proofErr/>
            <r><rPr><b/><i/></rPr><t>验</t></r>
            <r><rPr><b/></rPr><t>」</t></r><r><t>后</t></r></p>
            <p><r><rPr><i/></rPr><t>斜体 </t></r>
            <r><rPr><b/><i/></rPr><t>嵌套</t></r>
            <r><rPr><i/></rPr><t> 斜体</t></r></p>
            <p><r><rPr><b/><i/></rPr><t>首词</t></r>
            <r><rPr><b/></rPr><t> 续文</t></r>
            <del><r><delText>撤回</delText></r></del>
            <r><rPr><b/></rPr><t>结尾</t></r></p>
        </body></document>"#,
    )]);
    let mut text = import("docx", &doc).unwrap();
    for _ in 0..2 {
        for paragraph in [
            "前**「开发 *经验*」**后",
            "*斜体 **嵌套** 斜体*",
            "***首词* 续文结尾**",
        ] {
            assert!(text.contains(paragraph), "{text}");
        }
        assert!(!text.contains("撤回") && !text.contains("****"), "{text}");
        text = import("docx", &render(Format::Docx, &text)).unwrap();
    }
    let review = import_with_review("docx", &doc).unwrap();
    assert!(
        review.contains(r#"**<span class="deletion" author="">撤回</span>**结尾**"#),
        "{review}"
    );
}

#[test]
fn word_code_keeps_the_text_after_a_deleted_break_and_reviews_inline_edits() {
    let doc = package(&[(
        "word/document.xml",
        r#"<document><body>
        <p><pPr><pStyle val="SourceCode"/><rPr><del/></rPr></pPr>
           <r><t>let x = </t></r><del><r><delText>old()</delText></r></del>
           <ins><r><t>new()</t></r></ins></p>
        <p><pPr><pStyle val="SourceCode"/></pPr><r><t>;</t></r></p>
    </body></document>"#,
    )]);
    let final_text = import("docx", &doc).unwrap();
    assert!(final_text.contains("\nlet x = new();\n"), "{final_text}");
    let review = import_with_review("docx", &doc).unwrap();
    for s in [
        "old()",
        "new()",
        "class=\"deletion\"",
        "class=\"insertion\"",
        "class=\"paragraph-deletion\"",
    ] {
        assert!(review.contains(s), "{s}: {review}");
    }
}

const EDITED: &str = r#"<w:document xmlns:w="urn:w"><w:body>
  <w:p><w:r><w:t>前</w:t></w:r>
    <w:ins w:author="编辑 &amp; Co" w:date="2024-06-01T12:00:00Z"><w:r><w:t>新</w:t></w:r></w:ins>
    <w:del w:author="编辑"><w:r><w:delText>旧</w:delText></w:r></w:del>
    <w:commentRangeStart w:id="7"/><w:r><w:t>范围</w:t></w:r><w:commentRangeEnd w:id="7"/>
    <w:r><w:commentReference w:id="7"/></w:r>
    <w:moveFrom w:author="作者"><w:r><w:t>原位置</w:t></w:r></w:moveFrom>
    <w:moveTo w:author="作者"><w:r><w:t>新位置</w:t></w:r></w:moveTo>
    <w:del><w:r><w:footnoteReference w:id="2"/></w:r></w:del>
    <w:r><w:footnoteReference w:id="3"/></w:r>
  </w:p>
  <w:p><w:pPr><w:rPr><w:del w:author="编辑"/></w:rPr></w:pPr><w:r><w:t>合并</w:t></w:r></w:p>
  <w:p><w:r><w:t>段落</w:t></w:r></w:p>
  <w:tbl>
    <w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:p><w:r><w:t>表头</w:t></w:r></w:p></w:tc></w:tr>
    <w:tr><w:trPr><w:del w:author="编辑"/></w:trPr><w:tc><w:p><w:del w:author="编辑"><w:r><w:delText>撤回行</w:delText></w:r></w:del></w:p></w:tc></w:tr>
    <w:tr><w:tc><w:p><w:r><w:t>末行</w:t></w:r></w:p></w:tc></w:tr>
  </w:tbl>
  <w:p><w:pPr><w:pStyle w:val="SourceCode"/></w:pPr>
    <w:r><w:t>代码</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t>隐藏</w:t></w:r>
  </w:p>
  </w:body></w:document>"#;

fn word() -> Vec<u8> {
    package(&[
        ("word/document.xml", EDITED),
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships><Relationship Id="c" Type="urn:test/comments" Target="discussion.xml"/></Relationships>"#,
        ),
        (
            "word/discussion.xml",
            r#"<comments><comment id="7" author="A &quot; &lt; B" date="wrong"><p><r><t>请核对 &lt;内容&gt;</t></r></p><p><r><t>第二行</t></r></p></comment><comment id="9"><p><r><t>无关内容</t></r></p></comment></comments>"#,
        ),
        (
            "word/footnotes.xml",
            r#"<footnotes><footnote id="2"><p><r><t>撤回注释</t></r></p></footnote><footnote id="3"><p><r><t>留下的注</t></r></p></footnote></footnotes>"#,
        ),
    ])
}

fn check_final(md: &str) {
    for hidden in [
        "撤回",
        "请核对",
        "作者",
        "原位置",
        "旧",
        "隐藏",
        "无关内容",
        "class=",
        "|  |",
    ] {
        assert!(!md.contains(hidden), "{hidden}: {md}");
    }
    for visible in ["前新范围新位置", "合并段落", "末行", "留下的注", "代码"] {
        assert!(md.contains(visible), "{visible}: {md}");
    }
}

fn check_review(md: &str) {
    for name in [
        "insertion",
        "deletion",
        "paragraph-deletion",
        "comment-start",
        "comment-end",
        "row-deletion",
    ] {
        assert!(md.contains(&format!(r#"class="{name}""#)), "{name}: {md}");
    }
    for text in [
        "撤回行",
        "撤回注释",
        "原位置",
        "新位置",
        "编辑 &amp; Co",
        "2024-06-01T12:00:00Z",
        "第二行",
    ] {
        assert!(md.contains(text), "{text}: {md}");
    }
    assert_eq!(md.matches("请核对").count(), 1, "{md}");
    assert!(!md.contains("隐藏") && !md.contains("无关内容") && !md.contains("wrong"));
}

fn render(format: Format, md: &str) -> Vec<u8> {
    Export::new(format, md, "Review", "en", options())
        .unwrap()
        .render()
        .unwrap()
}

#[test]
fn inserted_rows_and_paragraph_breaks_round_trip_as_structural_revisions() {
    let mut review = r#"前段<span class="paragraph-insertion" author="QA"></span>

后段

| A | B |
|---|---|
| <span class="row-insertion" author="QA"></span>新增 | 样例 |
"#
    .to_owned();
    for (kind, ext) in [
        (Format::Odt, "odt"),
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
    ] {
        let output = render(kind, &review);
        let body = import(ext, &output).unwrap();
        assert!(
            body.contains("前段\n\n后段") && body.contains("新增") && !body.contains("class="),
            "{body}"
        );
        review = import_with_review(ext, &output).unwrap();
        for s in ["paragraph-insertion", "row-insertion", "新增", "样例"] {
            assert_eq!(review.matches(s).count(), 1, "{ext} {s}: {review}");
        }
    }
}

#[test]
fn deleted_rows_do_not_leak_across_vertical_merges_and_can_be_restored() {
    let md = r#"<table><caption>进度</caption>
    <tr><td rowspan="3">合并</td><td>当前</td></tr>
    <tr><td><span class="row-deletion" author="QA"></span>撤回中行</td></tr>
    <tr><td>保留尾行</td></tr>
    <tr><td colspan="2" rowspan="2"><span class="row-deletion" author="QA"></span>撤回上行</td><td>撤回同排</td></tr>
    <tr><td>末行</td></tr></table>"#;
    let mut review = md.to_owned();
    for (kind, ext) in [
        (Format::Odt, "odt"),
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
    ] {
        let bytes = render(kind, &review);
        if ext == "docx" {
            let xml = &unpack(&bytes)["word/document.xml"];
            assert!(
                xml.contains("撤回中行</w:delText>") && xml.contains("撤回同排</w:delText>"),
                "{xml}"
            );
        }
        let body = import(ext, &bytes).unwrap();
        assert!(
            !body.contains("撤回") && !body.contains("row-deletion"),
            "{ext}: {body}"
        );
        for visible in [
            "进度",
            "当前",
            "合并",
            "保留尾行",
            "末行",
            r#"rowspan="2""#,
            r#"colspan="2""#,
        ] {
            assert!(body.contains(visible), "{ext} {visible}: {body}");
        }
        assert_eq!(body.matches("<tr>").count(), 3, "{ext}: {body}");
        review = import_with_review(ext, &bytes).unwrap();
        assert_eq!(review.matches("row-deletion").count(), 2, "{ext}: {review}");
        assert_eq!(review.matches("<tr>").count(), 5, "{ext}: {review}");
        for s in [
            "撤回中行",
            "撤回上行",
            "撤回同排",
            r#"rowspan="3""#,
            r#"rowspan="2""#,
        ] {
            assert!(review.contains(s), "{ext} {s}: {review}");
        }
    }
}

#[test]
fn a_table_can_be_completely_removed_without_orphaning_the_review() {
    let md = r#"<table><thead><tr><th><span class="row-deletion" author="A"></span>撤回表头</th></tr></thead>
    <tr><td><span class="row-deletion" author="B"></span>撤回正文</td></tr></table>

结尾"#;
    for (kind, ext) in [(Format::Odt, "odt"), (Format::Docx, "docx")] {
        let bytes = render(kind, md);
        let body = import(ext, &bytes).unwrap();
        assert!(!body.contains("撤回") && body.contains("结尾"), "{body}");
        let review = import_with_review(ext, &bytes).unwrap();
        for s in [
            "撤回表头",
            "撤回正文",
            "结尾",
            r#"author="A""#,
            r#"author="B""#,
        ] {
            assert!(review.contains(s), "{ext}: {review}");
        }
        assert_eq!(review.matches("row-deletion").count(), 2, "{review}");
    }
    let third_party = package(&[(
        "content.xml",
        r#"<document><body><text>
       <tracked-changes><changed-region id="t"><deletion><table><table-row><table-cell><p>已删表</p></table-cell></table-row></table></deletion></changed-region></tracked-changes>
       <change change-id="t"/><p>独立正文</p>
    </text></body></document>"#,
    )]);
    assert_eq!(import("odt", &third_party).unwrap().trim(), "独立正文");
    let review = import_with_review("odt", &third_party).unwrap();
    assert!(
        review.contains("row-deletion") && review.contains("已删表"),
        "{review}"
    );
    assert!(
        !import("docx", &render(Format::Docx, &review))
            .unwrap()
            .contains("已删表")
    );
}

#[test]
fn a_shared_note_never_depends_on_accepting_or_rejecting_a_single_edit() {
    let md = r#"<span class="deletion" author="QA">删除[^1]</span>保留[^1]，再提[^1]。

<span class="insertion" author="QA">新增[^2]</span>基准[^2]。

| 标题 |
| --- |
| <span class="row-deletion" author="QA"></span>移除[^3] |
| 桌面[^3] |

[^1]: 共用注释

[^2]: 第二注释

[^3]: 表格注释"#;
    for (fmt, ext) in [(Format::Docx, "docx"), (Format::Odt, "odt")] {
        let bytes = render(fmt, md);
        let text = import(ext, &bytes).unwrap();
        let review = import_with_review(ext, &bytes).unwrap();
        for token in [
            "保留[^1]，再提[^1]。",
            "基准[^2]。",
            "桌面[^3]",
            "[^1]: 共用注释",
            "[^2]: 第二注释",
            "[^3]: 表格注释",
        ] {
            for draft in [&text, &review] {
                assert_eq!(draft.matches(token).count(), 1, "{ext} {token}: {draft}");
            }
        }
        assert!(!text.contains("删除") && !text.contains("移除"), "{text}");
        for token in ["新增[^2]", "删除[^1]", "移除[^3]"] {
            assert!(review.contains(token), "{ext}: {review}");
        }
        if ext == "docx" {
            let xml = &unpack(&bytes)["word/document.xml"];
            assert_eq!(xml.matches("<w:footnoteReference ").count(), 3, "{xml}");
            assert_eq!(xml.matches("NOTEREF ").count(), 4, "{xml}");
            assert_eq!(xml.matches("<w:delInstrText ").count(), 2, "{xml}");
            assert_eq!(xml.matches("<w:fldSimple ").count(), 1);
            for name in ["del", "ins"] {
                for edit in xml.split(&format!("<w:{name} ")).skip(1) {
                    let tracked = edit.split(&format!("</w:{name}>")).next().unwrap();
                    assert!(
                        !tracked.contains("<w:fldSimple ")
                            && !tracked.contains("footnoteReference"),
                        "{tracked}"
                    );
                }
            }
        }
    }
}

#[test]
fn word_defaults_to_final_text_and_explicit_review_round_trips() {
    let doc = word();
    check_final(&import("docx", &doc).unwrap());
    let review = import_with_review("docx", &doc).unwrap();
    check_review(&review);
    let output = render(Format::Docx, &review);
    let parts = unpack(&output);
    let document = &parts["word/document.xml"];
    assert!(document.contains("<w:delText") && document.contains("<w:trPr><w:del "));
    assert!(parts["word/comments.xml"].contains("请核对 &lt;内容&gt;"));
    assert!(parts["word/_rels/document.xml.rels"].contains("relationships/comments"));
    assert!(parts["[Content_Types].xml"].contains("wordprocessingml.comments+xml"));
    check_final(&import("docx", &output).unwrap());
    check_review(&import_with_review("docx", &output).unwrap());
    let odt = render(Format::Odt, &review);
    check_final(&import("odt", &odt).unwrap());
    check_review(&import_with_review("odt", &odt).unwrap());
}

#[test]
fn odf_changes_and_ranged_comments_are_resolved_only_at_matching_references() {
    let doc = package(&[(
        "content.xml",
        r#"<document><body><text>
    <tracked-changes>
      <changed-region id="a"><insertion><change-info><creator>Writer</creator></change-info></insertion></changed-region>
      <changed-region id="b"><deletion><change-info><creator>Editor</creator></change-info><p>旧词</p></deletion></changed-region>
      <changed-region id="c"><deletion><p>无关内容</p></deletion></changed-region>
    </tracked-changes>
    <p>原<change change-id="b"/><change-start change-id="a"/>新词<change-end change-id="a"/>和<annotation name="c1"><creator>QA</creator><p>复核</p></annotation>正文<span><annotation-end name="c1"/></span>。</p>
    <section display="none"><p>隐藏段落</p></section>
    </text></body></document>"#,
    )]);
    assert_eq!(import("odt", &doc).unwrap().trim(), "原新词和正文。");
    let md = import_with_review("odt", &doc).unwrap();
    for (kind, ext) in [(Format::Docx, "docx"), (Format::Odt, "odt")] {
        let output = render(kind, &md);
        let text = import(ext, &output).unwrap();
        assert!(text.ends_with("原新词和正文。\n"), "{text}");
        let again = import_with_review(ext, &output).unwrap();
        assert!(
            again.contains("复核</span>正文<span")
                && again.contains("旧词")
                && again.contains("Writer")
                && again.contains("Editor"),
            "{again}"
        );
        assert!(!again.contains("无关内容") && !again.contains("隐藏段落"));
    }
}

#[test]
fn threaded_comments_use_last_paragraph_ids_and_retain_resolution_across_formats() {
    let doc = package(&[
        (
            "docProps/core.xml",
            "<coreProperties><title>Review</title></coreProperties>",
        ),
        (
            "word/document.xml",
            r#"<document><body><p>
            <commentRangeStart id="41"/><commentRangeStart id="6"/><commentRangeStart id="21"/>
            <r><t>原文</t></r>
            <commentRangeEnd id="41"/><r><commentReference id="41"/></r>
            <commentRangeEnd id="6"/><r><commentReference id="6"/></r>
            <commentRangeEnd id="21"/><r><commentReference id="21"/></r>
            </p></body></document>"#,
        ),
        (
            "word/comments.xml",
            r#"<comments>
              <comment id="41"><p paraId="00000001"><r><t>问题</t></r></p><p paraId="000000aF"><r><t>补充</t></r></p></comment>
              <comment id="6" author="甲"><p paraId="00000002"><r><t>答复一</t></r></p></comment>
              <comment id="21" author="乙"><p><r><t>答复二</t></r></p><p paraId="00000003"><r><t>分段</t></r></p></comment>
              <comment id="33"><p paraId="00000004"><r><t>已移除</t></r></p></comment>
            </comments>"#,
        ),
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships><Relationship Id="r" Type="urn:test/commentsExtended" Target="data/extra.xml"/></Relationships>"#,
        ),
        (
            "word/data/extra.xml",
            r#"<commentsEx>
              <commentEx paraId="00000003" paraIdParent="000000AF" done="on"/>
              <commentEx paraId="000000AF" done="1"/>
              <commentEx paraId="00000002" paraIdParent="000000af" done="true"/>
              <commentEx paraId="00000004" done="1"/>
            </commentsEx>"#,
        ),
    ]);
    let mut review = import_with_review("docx", &doc).unwrap();
    let final_text = "---\ntitle: \"Review\"\n---\n\n原文";
    assert_eq!(import("docx", &doc).unwrap().trim(), final_text);
    let mut parent = "41";
    for (format, ext, next) in [
        (Format::Docx, "docx", "1"),
        (Format::Odt, "odt", "note1"),
        (Format::Docx, "docx", "1"),
    ] {
        assert_eq!(
            review
                .matches(&format!(r#"data-reply-to="{parent}""#))
                .count(),
            2,
            "{review}"
        );
        assert_eq!(
            review.matches(r#"data-resolved="true""#).count(),
            3,
            "{review}"
        );
        assert_eq!(
            review.matches(r#"class="comment-end""#).count(),
            3,
            "{review}"
        );
        for value in ["问题<br>补充", "答复一", "答复二<br>分段", "甲", "乙"] {
            assert_eq!(review.matches(value).count(), 1, "{review}");
        }
        assert!(!review.contains("已移除"));
        let bytes = render(format, &review);
        let parts = unpack(&bytes);
        if ext == "docx" {
            assert!(parts["[Content_Types].xml"].contains("commentsExtended+xml"));
            assert!(
                parts["word/_rels/document.xml.rels"].contains("relationships/commentsExtended")
            );
            assert_eq!(
                parts["word/commentsExtended.xml"]
                    .matches(r#"paraIdParent="00000001""#)
                    .count(),
                2
            );
        } else {
            assert_eq!(
                parts["content.xml"]
                    .matches(r#"loext:parent-name="note1""#)
                    .count(),
                2
            );
        }
        assert_eq!(import(ext, &bytes).unwrap().trim(), final_text);
        review = import_with_review(ext, &bytes).unwrap();
        parent = next;
    }
    assert_eq!(review.matches(r#"data-reply-to="1""#).count(), 2);
}

#[test]
fn comments_are_not_duplicated_or_left_open_when_a_range_end_is_edited_away() {
    let md = r#"<span class="comment-start" id="x" author="A">单点</span>普通文字"#;
    let data = render(Format::Docx, md);
    let parts = unpack(&data);
    assert_eq!(
        parts["word/document.xml"]
            .matches("commentReference")
            .count(),
        1
    );
    let text = import_with_review("docx", &data).unwrap();
    assert!(text.contains(r#"class="comment-end""#) && text.contains("</span>普通文字"));
    assert_eq!(import("docx", &data).unwrap().trim(), "普通文字");
    assert!(import_with_review("html", b"<p>body</p>").is_err());
}

#[test]
fn word_format_changes_keep_previous_properties_separate_from_the_final_text() {
    let doc = package(&[(
        "word/document.xml",
        r#"<document><body>
        <p><r><rPr><b/><rPrChange author="编辑"><rPr/></rPrChange></rPr><t>新增粗体</t></r>
           <r><t>与</t></r>
           <r><rPr><iCs/><rPrChange author="审校"><rPr><i/><iCs/></rPr></rPrChange></rPr><t>取消斜体</t></r></p>
        <p><r><rPr><u val="single"/><rPrChange author="QA"><rPr/></rPrChange></rPr><t>下划线</t></r>
           <r><rPr><strike/><rPrChange author="QA"><rPr/></rPrChange></rPr><t>删除线</t></r></p>
        <p><r><rPr><vertAlign val="superscript"/><rPrChange author="QA"><rPr/></rPrChange></rPr><t>上标</t></r>
           <r><rPr><vertAlign val="subscript"/><rPrChange author="QA"><rPr/></rPrChange></rPr><t>下标</t></r></p>
        <p><pPr><jc val="center"/><pPrChange author="QA"><pPr/></pPrChange></pPr>
           <r><t>居中</t></r></p>
        <p><pPr><ind left="600"/><jc val="right"/><pPrChange author="QA"><pPr>
           <ind left="240"/><jc val="right"/></pPr></pPrChange></pPr><r><t>缩进段落</t></r></p>
        </body></document>"#,
    )]);
    let review = import_with_review("docx", &doc).unwrap();
    assert_eq!(
        review.matches(r#"class="format-change""#).count(),
        6,
        "{review}"
    );
    assert_eq!(
        review.matches(r#"class="paragraph-format-change""#).count(),
        2,
        "{review}"
    );
    assert!(review.contains(r#"author="审校" data-before="italic">取消斜体</span>"#));
    assert!(review.contains(r#"data-before="text-align: right;margin-left: 12pt;""#));
    let bytes = render(Format::Docx, &review);
    let parts = unpack(&bytes);
    let xml = &parts["word/document.xml"];
    assert_eq!(xml.matches("<w:rPrChange ").count(), 6, "{xml}");
    assert_eq!(xml.matches("<w:pPrChange ").count(), 2, "{xml}");
    assert!(xml.contains("<w:rPr><w:i/><w:iCs/></w:rPr></w:rPrChange>"));
    let observed = import_with_review("docx", &bytes).unwrap();
    assert!(observed.contains(review.trim()), "{observed}");
    let odt_review = import_with_review("odt", &render(Format::Odt, &review)).unwrap();
    assert_eq!(
        odt_review.matches(r#"class="format-change""#).count(),
        6,
        "{odt_review}"
    );
    assert!(
        odt_review.contains("审校") && odt_review.contains("data-before=\"italic\""),
        "{odt_review}"
    );
    for text in [
        import("docx", &doc).unwrap(),
        import("docx", &bytes).unwrap(),
        import("odt", &render(Format::Odt, &review)).unwrap(),
    ] {
        for expected in [
            "**新增粗体**与取消斜体",
            "<u>下划线</u>",
            "~~删除线~~",
            "<sup>上标</sup>",
            "<sub>下标</sub>",
            "text-align: center;",
            "margin-left: 30pt;",
        ] {
            assert!(text.contains(expected), "missing {expected}: {text}");
        }
        assert!(
            !text.contains("format-change") && !text.contains("审校"),
            "{text}"
        );
    }
}

#[test]
fn format_revisions_ignore_hidden_text_and_unknown_properties_and_keep_section_order() {
    let doc = package(&[(
        "word/document.xml",
        r#"<document><body>
            <p><r><rPr><bCs/><iCs/></rPr><t>正常</t></r></p>
            <p><r><rPr><bCs/></rPr><t>سلام</t></r></p>
            <p><r><rPr><cs/><iCs/></rPr><t>CS</t></r></p>
            <p><r><rPr><vanish/><rPrChange author="不可见"><rPr><i/></rPr></rPrChange></rPr><t>不可见</t></r>
               <r><rPr><rPrChange author="忽略"><rPr><color val="bogus"/><unknown/></rPr></rPrChange></rPr><t>正文</t></r>
               <r><rPr><rPrChange author="校色"><rPr><color val="00FFFF"/></rPr></rPrChange></rPr><t>颜色</t></r></p>
        </body></document>"#,
    )]);
    let review = import_with_review("docx", &doc).unwrap();
    assert!(
        review.contains("正常") && !review.contains("*正常"),
        "{review}"
    );
    assert!(
        review.contains("**سلام**") && review.contains("*CS*"),
        "{review}"
    );
    assert!(review.contains("正文") && !review.contains("不可见") && !review.contains("忽略"));
    assert!(
        review.contains("校色") && review.contains("data-before-style=\"color: #00FFFF;\""),
        "{review}"
    );
    let bytes = render(
        Format::Docx,
        r#"<span class="format-change" author="QA" data-before="superscript subscript">冲突</span>与<span class="format-change" author="QA" data-before="unknown">未知</span>保留。

<p style="text-align: center;"><span class="format-change" author="甲&amp;乙" data-before="bold highlight"><i>文字</i></span><span class="paragraph-format-change" author="QA" data-before="margin-left: 12pt;bad: &quot;unknown;"></span></p>

<div class="page-break" data-page-section="nextPage" data-page-size="500pt 700pt"></div>

后文
"#,
    );
    let parts = unpack(&bytes);
    let xml = &parts["word/document.xml"];
    assert_eq!(xml.matches("<w:rPrChange ").count(), 1, "{xml}");
    assert!(
        xml.contains("甲&amp;乙") && !xml.contains("unknown"),
        "{xml}"
    );
    assert!(xml.contains("冲突") && xml.contains("未知") && xml.contains("文字"));
    assert!(
        xml.find("<w:sectPr").unwrap() < xml.find("<w:pPrChange ").unwrap(),
        "{xml}"
    );
    let text = import_with_review("docx", &bytes).unwrap();
    assert!(text.contains(r#"data-before="bold highlight""#), "{text}");
    assert!(
        text.contains(r#"data-before="margin-left: 12pt;""#),
        "{text}"
    );
}
