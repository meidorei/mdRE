import type { Muya } from '../../../muya';
import type { IParagraphState } from '../../../state/types';
import type ParagraphContent from '../../content/paragraphContent';
import { CLASS_NAMES } from '../../../config';
import { mixins } from '../../../utils';
import Parent from '../../base/parent';
import LeafQueryBlock from '../../mixins/leafQueryBlock';
import { ScrollPage } from '../../scrollPage';

// Keep only the empty element. Live blocks, inline text and event handlers
// are attached to independent clones, never to the template.
const templates = new WeakMap<Muya, HTMLElement>();

@mixins(LeafQueryBlock)
class Paragraph extends Parent {
    static override blockName = 'paragraph';

    static create(muya: Muya, state: IParagraphState) {
        const paragraph = new Paragraph(muya);

        paragraph.append(
            ScrollPage.loadBlock('paragraph.content').create(muya, state.text),
        );

        return paragraph;
    }

    override get path() {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset];
    }

    constructor(muya: Muya) {
        super(muya);
        this.tagName = 'p';
        this.classList = [CLASS_NAMES.MU_PARAGRAPH];
        this.createDomNode();
    }

    protected override createElement() {
        let template = templates.get(this.muya);
        if (!template) {
            template = super.createElement();
            templates.set(this.muya, template);
        }
        return template.cloneNode(false) as HTMLElement;
    }

    override getState(): IParagraphState {
        return {
            name: 'paragraph',
            text: (this.children.head as ParagraphContent).text,
        };
    }
}

export default Paragraph;
