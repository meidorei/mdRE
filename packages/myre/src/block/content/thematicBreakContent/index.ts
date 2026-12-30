import type { MyRE } from '../../../myre';
import type { IRenderCursor } from '../../../selection/types';
import { isKeyboardEvent } from '../../../utils';
import Format from '../../base/format';
import { ScrollPage } from '../../scrollPage';

class ThematicBreakContent extends Format {
    static override blockName = 'thematicbreak.content';

    static create(myRE: MyRE, text: string) {
        const content = new ThematicBreakContent(myRE, text);

        return content;
    }

    constructor(myRE: MyRE, text: string) {
        super(myRE, text);
        this.classList = [...this.classList, 'mu-thematic-break-content'];
        this.createDomNode();
    }

    override getAnchor() {
        return this.parent;
    }

    override update(cursor?: IRenderCursor, highlights = []) {
        return this.inlineEngine.patch(this, cursor, highlights);
    }

    override enterHandler(event: Event) {
        const { text, myRE } = this;
        const { start, end } = this.getCursor()!;
        if (start.offset === end.offset && start.offset === 0) {
            event.preventDefault();
            event.stopPropagation();
            const newState = {
                name: 'paragraph',
                text: '',
            };
            const emptyParagraph = ScrollPage.loadBlock(newState.name).create(
                myRE,
                newState,
            );
            const thematicBreak = this.parent;
            thematicBreak!.parent!.insertBefore(emptyParagraph, thematicBreak);
        }
        else if (isKeyboardEvent(event)) {
            const offset = text.length;
            this.setCursor(offset, offset);
            super.enterHandler(event);
        }
    }

    override backspaceHandler(event: Event) {
        const { start, end } = this.getCursor()!;
        if (start.offset === 0 && end.offset === 0) {
            event.preventDefault();
            this.text = '';
            this.convertToParagraph();
        }
        else {
            super.backspaceHandler(event);
        }
    }
}

export default ThematicBreakContent;
