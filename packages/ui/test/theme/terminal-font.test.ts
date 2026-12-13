import '../terminal/harness';
import { afterEach, describe, expect, it } from 'vitest';
import { mountXterm, type XtermMount } from '../../src/terminal';
import { applyTokens } from './tokens';

const FACE = 'JetBrains Mono Variable';

let mounted: XtermMount | null = null;
let removeTokens: (() => void) | null = null;

afterEach(() => {
  mounted?.dispose();
  mounted = null;
  removeTokens?.();
  removeTokens = null;
  Reflect.deleteProperty(document, 'fonts');
});

/** A font set whose mono face is either loaded already or arrives when `arrive` is called. */
function fakeFonts(loaded: boolean): { arrive: () => void; asked: string[] } {
  let arrive = (): void => undefined;
  const asked: string[] = [];
  const arrival = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      check: () => loaded,
      load: (font: string) => {
        asked.push(font);
        return arrival.then(() => []);
      },
    },
  });
  return { arrive: () => arrive(), asked };
}

function mount(): XtermMount {
  const host = document.createElement('div');
  document.body.append(host);
  mounted = mountXterm(host);
  return mounted;
}

describe('F42 · the terminal is measured on the bundled face', () => {
  it('a face already loaded is the family from the start', () => {
    removeTokens = applyTokens(document);
    const fonts = fakeFonts(true);
    const { term } = mount();
    expect(term.options.fontFamily).toContain(FACE);
    expect(term.options.fontSize).toBe(13);
    expect(fonts.asked).toEqual([]);
  });

  it('a face still loading is asked for at 13px and named only once it arrives', async () => {
    removeTokens = applyTokens(document);
    const fonts = fakeFonts(false);
    const { term } = mount();
    expect(fonts.asked).toEqual([expect.stringMatching(new RegExp(`^13px .*${FACE}`))]);
    expect(term.options.fontFamily ?? '').not.toContain(FACE);

    fonts.arrive();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(term.options.fontFamily).toContain(FACE);
  });

  it('a terminal disposed before the face arrives is left alone', async () => {
    removeTokens = applyTokens(document);
    const fonts = fakeFonts(false);
    const { term, dispose } = mount();
    dispose();
    mounted = null;
    fonts.arrive();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(term.options.fontFamily ?? '').not.toContain(FACE);
  });
});
