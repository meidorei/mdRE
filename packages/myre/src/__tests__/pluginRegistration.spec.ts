// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

let originalPlugins: typeof MyRE.plugins;

beforeEach(() => {
    originalPlugins = MyRE.plugins;
    MyRE.plugins = [];
});

afterEach(() => {
    MyRE.plugins = originalPlugins;
});

it('creates and destroys one tool per plugin name using the latest registration', () => {
    const created = vi.fn();
    const destroyed = vi.fn();
    class ImageTool {
        static pluginName = 'imageSelector';

        constructor(_myRE: MyRE, options: Record<string, unknown>) {
            created(options);
        }

        destroy() {
            destroyed();
        }
    }

    MyRE.use(ImageTool, {
        imagePathPicker: 'old',
    });
    class UpdatedImageTool extends ImageTool {}
    const imagePathPicker = vi.fn();
    MyRE.use(UpdatedImageTool, {
        imagePathPicker,
    });
    MyRE.use(UpdatedImageTool, {
        imagePathPicker,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, {
        markdown: '\n',
    });
    try {
        myRE.init();
        expect(created).toHaveBeenCalledExactlyOnceWith({
            imagePathPicker,
        });
    }
    finally {
        myRE.destroy();
    }
    expect(destroyed).toHaveBeenCalledTimes(1);
});
