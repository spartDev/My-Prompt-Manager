import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { expectCostRatioUnder } from '../../test/utils/costRatio';
import type {
  CustomSite,
  CustomSiteConfiguration,
  ElementFingerprint,
  EncodedCustomSitePayloadV1
} from '../../types';
import { ConfigurationEncoder, ConfigurationEncoderError } from '../configurationEncoder';

const canonicalizeFingerprintForTest = (fingerprint: ElementFingerprint): ElementFingerprint => {
  const canonical: ElementFingerprint = {
    primary: {},
    secondary: {
      tagName: fingerprint.secondary.tagName
    },
    content: {},
    context: {},
    attributes: {},
    meta: {
      generatedAt: fingerprint.meta.generatedAt,
      url: fingerprint.meta.url,
      confidence: fingerprint.meta.confidence
    }
  };

  const primaryKeys = ['id', 'dataTestId', 'dataId', 'name', 'ariaLabel'] as const;
  for (const key of primaryKeys) {
    const value = fingerprint.primary[key];
    if (value !== undefined) {
      canonical.primary[key] = value;
    }
  }

  const secondaryKeys = ['type', 'role', 'placeholder'] as const;
  for (const key of secondaryKeys) {
    const value = fingerprint.secondary[key];
    if (value !== undefined) {
      canonical.secondary[key] = value;
    }
  }

  const contentKeys = ['textContent', 'textHash'] as const;
  for (const key of contentKeys) {
    const value = fingerprint.content[key];
    if (value !== undefined) {
      canonical.content[key] = value;
    }
  }

  const contextKeys = ['parentId', 'parentDataTestId', 'parentTagName', 'siblingIndex', 'siblingCount', 'depth'] as const;
  for (const key of contextKeys) {
    const value = fingerprint.context[key];
    if (value !== undefined) {
      (canonical.context as Record<string, string | number | undefined>)[key] = value;
    }
  }

  const attributeKeys = Object.keys(fingerprint.attributes).sort();
  for (const key of attributeKeys) {
    canonical.attributes[key] = fingerprint.attributes[key];
  }

  if (fingerprint.classPatterns && fingerprint.classPatterns.length > 0) {
    canonical.classPatterns = [...fingerprint.classPatterns].sort();
  }

  return canonical;
};

const canonicalizePayloadForTest = (payload: Omit<EncodedCustomSitePayloadV1, 'c'>): string => {
  const canonical: Omit<EncodedCustomSitePayloadV1, 'c'> = {
    v: payload.v,
    h: payload.h,
    n: payload.n
  };

  if (payload.p) {
    const canonicalPositioning: Partial<NonNullable<EncodedCustomSitePayloadV1['p']>> = {};

    if (payload.p.s !== undefined) {
      canonicalPositioning.s = payload.p.s;
    }

    if (payload.p.fp) {
      canonicalPositioning.fp = canonicalizeFingerprintForTest(payload.p.fp);
    }

    canonicalPositioning.pl = payload.p.pl;

    if (payload.p.ox !== undefined) {
      canonicalPositioning.ox = payload.p.ox;
    }
    if (payload.p.oy !== undefined) {
      canonicalPositioning.oy = payload.p.oy;
    }
    if (payload.p.z !== undefined) {
      canonicalPositioning.z = payload.p.z;
    }
    if (payload.p.d !== undefined) {
      canonicalPositioning.d = payload.p.d;
    }

    canonical.p = canonicalPositioning as NonNullable<EncodedCustomSitePayloadV1['p']>;
  }

  return JSON.stringify(canonical);
};

const computeLegacyChecksumForTest = (value: string): string => {
  const encoder = new TextEncoder();
  const data = encoder.encode(value);

  let hash = 0;
  for (const byte of data) {
    hash = (Math.imul(hash, 31) + byte) >>> 0;
  }

  return hash.toString(16).padStart(8, '0');
};

describe('ConfigurationEncoder', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // What a pick keeps since My-Prompt-Manager-je37: no page address, no text
  const sampleFingerprint: ElementFingerprint = {
    primary: {
      id: 'prompt-input',
      dataTestId: 'composer-input'
    },
    secondary: {
      tagName: 'textarea',
      role: 'textbox',
      placeholder: 'Type your message'
    },
    content: {},
    context: {
      parentId: 'composer-root',
      siblingIndex: 2,
      siblingCount: 4,
      depth: 6
    },
    attributes: {
      'aria-controls': 'composer-input',
      'data-role': 'prompt-input'
    },
    classPatterns: ['composer', 'input'],
    meta: {
      generatedAt: 1700000000000,
      confidence: 'high'
    }
  };

  const baseCustomSite: CustomSite = {
    hostname: 'example.com',
    displayName: 'Example Site',
    enabled: true,
    dateAdded: Date.now(),
    positioning: {
      mode: 'custom',
      selector: '#prompt-input',
      placement: 'inside-end',
      offset: { x: 12, y: -4 },
      zIndex: 1500,
      description: 'Place widget near the footer',
      fingerprint: sampleFingerprint
    }
  };

  const expectedConfiguration: CustomSiteConfiguration = {
    hostname: 'example.com',
    displayName: 'Example Site',
    positioning: {
      mode: 'custom',
      selector: '#prompt-input',
      placement: 'inside-end',
      offset: { x: 12, y: -4 },
      zIndex: 1500,
      description: 'Place widget near the footer',
      fingerprint: sampleFingerprint
    }
  };

  it('encodes and decodes a configuration preserving core fields', async () => {
    const encoded = await ConfigurationEncoder.encode(baseCustomSite);
    expect(typeof encoded).toBe('string');
    expect(encoded.length).toBeGreaterThan(0);

    const decoded = await ConfigurationEncoder.decode(encoded);

    expect(decoded).toEqual(expectedConfiguration);
  });

  it('rejects invalid encoded strings', async () => {
    await expect(ConfigurationEncoder.decode('not-a-valid-code')).rejects.toMatchObject({
      code: 'INVALID_FORMAT'
    });
  });

  it('detects tampered payloads using checksum', async () => {
    const encoded = await ConfigurationEncoder.encode(baseCustomSite);
    const serialized = decompressFromEncodedURIComponent(encoded);
    if (!serialized) {
      throw new Error('Failed to decompress test payload');
    }
    const payload = JSON.parse(serialized) as Record<string, unknown>;
    payload.n = 'Tampered Name';
    const tampered = compressToEncodedURIComponent(JSON.stringify(payload));

    await expect(ConfigurationEncoder.decode(tampered)).rejects.toMatchObject({
      code: 'CHECKSUM_FAILED'
    });
  });

  it('blocks configurations with unsafe selectors', async () => {
    const maliciousSite: CustomSite = {
      ...baseCustomSite,
      positioning: {
        mode: 'custom',
        selector: 'input[href="javascript:alert(1)"]',
        placement: 'before'
      }
    };

    await expect(ConfigurationEncoder.encode(maliciousSite)).rejects.toSatisfy(
      (error: ConfigurationEncoderError) =>
        error instanceof ConfigurationEncoderError &&
        ['SECURITY_VIOLATION', 'VALIDATION_ERROR'].includes(error.code)
    );
  });

  it('supports configurations that rely solely on fingerprints', async () => {
    const fingerprintOnlySite: CustomSite = {
      ...baseCustomSite,
      positioning: {
        mode: 'custom',
        fingerprint: sampleFingerprint,
        placement: 'inside-end'
      }
    };

    const encoded = await ConfigurationEncoder.encode(fingerprintOnlySite);
    const decoded = await ConfigurationEncoder.decode(encoded);

    expect(decoded.positioning?.fingerprint).toBeDefined();
    expect(decoded.positioning?.selector).toBe('');
    expect(decoded.positioning?.fingerprint?.secondary.tagName).toBe('textarea');
  });

  // Copilot on PR #639: the escaped `#` was read as an id. The configuration was then refused with no
  // other way to its element, and lost its selector with one
  it.each([
    ['its selector alone', undefined],
    ['its fingerprint too', sampleFingerprint]
  ])('keeps the selector of a class with an escaped #, the configuration holding %s', async (_case, fingerprint) => {
    const selector = '.bg-\\[\\#fff\\] textarea';
    const encoded = await ConfigurationEncoder.encode({
      ...baseCustomSite,
      positioning: { mode: 'custom', selector, placement: 'inside-end', ...(fingerprint && { fingerprint }) }
    });

    expect((await ConfigurationEncoder.decode(encoded)).positioning?.selector).toBe(selector);
  });

  // Copilot on PR #639: `\s` ended the name at a U+00A0, which the browser reads as part of it
  it.each(['#composer\u00A0session-send', 'textarea[data-testid\u00A0="merger"]'])('leaves %j out of the configuration code', async (selector) => {
    const positioning = { mode: 'custom' as const, selector, placement: 'inside-end' as const, fingerprint: sampleFingerprint };
    const decoded = await ConfigurationEncoder.decode(await ConfigurationEncoder.encode({ ...baseCustomSite, positioning }));

    expect(decoded.positioning?.selector).toBe('');
    await expect(ConfigurationEncoder.encode({ ...baseCustomSite, positioning: { ...positioning, fingerprint: undefined } })).rejects.toBeInstanceOf(ConfigurationEncoderError);
  });

  it('reports validation issues for incomplete payloads', () => {
    const config: CustomSiteConfiguration = {
      hostname: '',
      displayName: '',
      positioning: {
        mode: 'custom',
        selector: '',
        placement: 'before'
      }
    };

    const result = ConfigurationEncoder.validate(config);

    expect(result.isValid).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'hostname' }),
        expect.objectContaining({ field: 'displayName' }),
        expect.objectContaining({ field: 'positioning.selector' })
      ])
    );
  });

  it('decodes payloads that were generated with the legacy checksum', async () => {
    const encoded = await ConfigurationEncoder.encode(baseCustomSite);
    const serialized = decompressFromEncodedURIComponent(encoded);
    if (!serialized) {
      throw new Error('Failed to decompress encoded payload');
    }

    const payload = JSON.parse(serialized) as EncodedCustomSitePayloadV1;
    const { c: _currentChecksum, ...rest } = payload;
    const canonical = canonicalizePayloadForTest(rest);
    const legacyChecksum = computeLegacyChecksumForTest(canonical);

    const legacyPayload: EncodedCustomSitePayloadV1 = {
      ...rest,
      c: legacyChecksum
    };

    const legacyEncoded = compressToEncodedURIComponent(JSON.stringify(legacyPayload));
    const decoded = await ConfigurationEncoder.decode(legacyEncoded);

    expect(decoded).toEqual(expectedConfiguration);
  });

  it('falls back to a deterministic checksum when Web Crypto is unavailable', async () => {
    const cryptoGetterSpy = vi.spyOn(globalThis, 'crypto', 'get').mockReturnValue(undefined as unknown as Crypto);

    const encodedWithoutWebCrypto = await ConfigurationEncoder.encode(baseCustomSite);

    cryptoGetterSpy.mockRestore();

    const serialized = decompressFromEncodedURIComponent(encodedWithoutWebCrypto);
    if (!serialized) {
      throw new Error('Failed to decompress fallback payload');
    }

    const payload = JSON.parse(serialized) as EncodedCustomSitePayloadV1;
    expect(payload.c).toMatch(/^[0-9a-f]{16}$/);

    const decoded = await ConfigurationEncoder.decode(encodedWithoutWebCrypto);
    expect(decoded).toEqual(expectedConfiguration);
  });

  // My-Prompt-Manager-je37: a pick stored before the change, and a code made before it
  describe('a Custom site picked before je37', () => {
    const DRAFT = 'Draft: merger closes Friday';
    const EMAIL = ['jane.doe', 'example.org'].join('@');
    const OPAQUE = ['a8f3c2e1', 'b7d94e06'].join('');
    const UUID = ['e5f6a7b8', '1c2d', '4e5f', '8a9b', '0c1d2e3f4a5b'].join('-');
    const PAGE = `https://example.com/workspace/42?email=${encodeURIComponent(EMAIL)}#reply-7c1d`;
    const PRIVATE = [PAGE, '/workspace/42', '?email', encodeURIComponent(EMAIL), EMAIL, '#reply-7c1d', DRAFT, 'merger', 'hello', OPAQUE, UUID];

    /** The fingerprint 2.0.0 stored for a composer picked while it held a draft */
    const storedFingerprint: ElementFingerprint = {
      primary: { id: 'prompt-input', dataTestId: 'composer-input', dataId: OPAQUE, ariaLabel: 'Write a message' },
      secondary: { tagName: 'textarea', placeholder: 'Type your message' },
      content: { textContent: DRAFT, textHash: 'icuibp' },
      context: { parentId: UUID, parentTagName: 'div', siblingIndex: 0, siblingCount: 1, depth: 4 },
      attributes: { 'data-draft': 'hello', 'data-id': OPAQUE, 'data-testid': 'composer-input', 'aria-multiline': 'true' },
      classPatterns: ['composer'],
      meta: { generatedAt: 1_760_000_000_000, url: PAGE, confidence: 'high' }
    };

    /** What a configuration code keeps of it */
    const keptFingerprint: ElementFingerprint = {
      primary: { id: 'prompt-input', dataTestId: 'composer-input', ariaLabel: 'Write a message' },
      secondary: { tagName: 'textarea', placeholder: 'Type your message' },
      content: {},
      context: { parentTagName: 'div', siblingIndex: 0, siblingCount: 1, depth: 4 },
      attributes: { 'data-testid': 'composer-input', 'aria-multiline': 'true' },
      classPatterns: ['composer'],
      meta: { generatedAt: 1_760_000_000_000, confidence: 'high' }
    };

    const storedSite = (selector: string | undefined, fingerprint: ElementFingerprint | undefined): CustomSite => ({
      hostname: 'example.com',
      displayName: 'Example Site',
      enabled: true,
      dateAdded: 1_760_000_000_000,
      positioning: {
        mode: 'custom',
        placement: 'before',
        ...(selector === undefined ? {} : { selector }),
        ...(fingerprint ? { fingerprint } : {})
      }
    });

    const expectNoneOf = (serialized: string) => {
      for (const value of PRIVATE) {
        expect(serialized, `holds "${value}"`).not.toContain(value);
      }
    };

    it('exports neither the page address, nor the text, nor a value a pick no longer keeps, and keeps the rest', async () => {
      const encoded = await ConfigurationEncoder.encode(storedSite('#prompt-input', storedFingerprint));

      expectNoneOf(decompressFromEncodedURIComponent(encoded) ?? '');
      const decoded = await ConfigurationEncoder.decode(encoded);
      expectNoneOf(JSON.stringify(decoded));
      expect(decoded.positioning?.fingerprint).toEqual(keptFingerprint);
      expect(decoded.positioning?.selector).toBe('#prompt-input');
    });

    it.each([
      ['a draft copied into data-draft', 'textarea[data-draft="hello"]'],
      ['a token in data-id', `textarea[data-id="${OPAQUE}"]`],
      ["a session id on an ancestor", `#${UUID} > div > textarea`],
      ['an e-mail address in an escaped id', `#${EMAIL.replace(/[.@]/g, (character) => `\\${character}`)}`],
      // My-Prompt-Manager-13zv's selectors holding "<" in a value: left out, never shared changed
      ['an id with "<", escaped', '#a\\<b'],
      ['a data- attribute whose quoted value holds a tag', 'textarea[data-placeholder="Ask <anything>"]'],
      // Read before isSelectorSafe: an unsafe selector that names such a value is left out, not refused
      ['a script address in an attribute', 'a[href="javascript:alert(1)"]'],
      // My-Prompt-Manager-b9sb takes a comment and a url() in a selector: a quote in one opens no quoted
      // value for the browser, so neither hides the draft from the rule
      ['a draft after a comment that reads as another value', `textarea[data-draft/*="true"]*/="${DRAFT}"]`],
      ['a draft after a url() that reads as a label', `:is(url([aria-label="),[data-draft="i] ${DRAFT}"])`]
    ])('leaves out a selector that names %s, and the fingerprint places the button', async (_name, selector) => {
      const encoded = await ConfigurationEncoder.encode(storedSite(selector, storedFingerprint));

      expectNoneOf(decompressFromEncodedURIComponent(encoded) ?? '');
      const decoded = await ConfigurationEncoder.decode(encoded);
      expect(decoded.positioning?.selector).toBe('');
      expect(decoded.positioning?.fingerprint).toEqual(keptFingerprint);
    });

    // CodeRabbit on PR #639: a label was cut to its first 160 characters (a placeholder to 120, an
    // attribute's name to 60 and its value to 160) before its rule read it, so a word the rule
    // refuses, past the cut, no longer refused it. The matcher compares them whole, so a cut value
    // never matched the page's either: a value over its cap is left out, not cut
    describe('a value longer than a configuration code keeps', () => {
      const exported = async (fingerprint: ElementFingerprint): Promise<ElementFingerprint | undefined> => {
        const encoded = await ConfigurationEncoder.encode(storedSite('#prompt-input', fingerprint));
        expectNoneOf(decompressFromEncodedURIComponent(encoded) ?? '');
        const decoded = await ConfigurationEncoder.decode(encoded);
        return decoded.positioning?.fingerprint;
      };
      const pastTheCut = (cap: number) => `${DRAFT}${' '.repeat(cap)}session`;

      it('leaves out an aria-label whose sensitive word comes after its first 160 characters', async () => {
        const kept = await exported({ ...storedFingerprint, primary: { ...storedFingerprint.primary, ariaLabel: pastTheCut(160) } });

        expect(kept?.primary).toEqual({ id: 'prompt-input', dataTestId: 'composer-input' });
      });

      it('leaves out a placeholder whose sensitive word comes after its first 120 characters', async () => {
        const kept = await exported({ ...storedFingerprint, secondary: { ...storedFingerprint.secondary, placeholder: pastTheCut(120) } });

        expect(kept?.secondary).toEqual({ tagName: 'textarea' });
      });

      it('leaves out a label one character over its cap, and keeps one at its cap, whole', async () => {
        const atCap = { ariaLabel: 'a'.repeat(160), placeholder: 'p'.repeat(120) };
        const overCap = { ariaLabel: 'a'.repeat(161), placeholder: 'p'.repeat(121) };

        const keptAtCap = await exported({
          ...storedFingerprint,
          primary: { ...storedFingerprint.primary, ariaLabel: atCap.ariaLabel },
          secondary: { ...storedFingerprint.secondary, placeholder: atCap.placeholder }
        });
        const keptOverCap = await exported({
          ...storedFingerprint,
          primary: { ...storedFingerprint.primary, ariaLabel: overCap.ariaLabel },
          secondary: { ...storedFingerprint.secondary, placeholder: overCap.placeholder }
        });

        expect(keptAtCap?.primary.ariaLabel).toBe(atCap.ariaLabel);
        expect(keptAtCap?.secondary.placeholder).toBe(atCap.placeholder);
        expect(keptOverCap?.primary).not.toHaveProperty('ariaLabel');
        expect(keptOverCap?.secondary).not.toHaveProperty('placeholder');
      });

      it.each([
        ['a list of ids whose last one, past the first 160 characters, holds session', 'aria-describedby', `${'hint '.repeat(32)}session-hint`],
        ['a name whose sensitive word comes after its first 60 characters', `data-${'x'.repeat(55)}-session`, 'true']
      ])('leaves out an attribute with %s', async (_case, name, value) => {
        const kept = await exported({ ...storedFingerprint, attributes: { ...storedFingerprint.attributes, [name]: value } });

        expect(kept?.attributes).toEqual(keptFingerprint.attributes);
      });
    });

    // CodeRabbit on PR #639, pass 2: an identifier was read only once sanitized, so ` prompt-input `
    // was kept as `prompt-input`, a value the page never gave the element. The matcher compares it
    // whole, so it no longer found the element picked, and could find another whose id it is
    it('leaves out an identifier that is shaped as one only once sanitized, as stored it is not', async () => {
      const encoded = await ConfigurationEncoder.encode(storedSite('#prompt-input', {
        ...storedFingerprint,
        primary: { id: ' prompt-input ', dataTestId: '<b>composer-input</b>', dataId: 'composer\n', name: ' message', ariaLabel: 'Write a message' },
        context: { ...storedFingerprint.context, parentId: ' composer-root ', parentDataTestId: '<i>composer</i>' }
      }));

      const kept = (await ConfigurationEncoder.decode(encoded)).positioning?.fingerprint;
      expect(kept?.primary).toEqual({ ariaLabel: 'Write a message' });
      expect(kept?.context).toEqual(keptFingerprint.context);
    });

    // My-Prompt-Manager-j6ge: the type, the role, the class patterns and the tags were read only once sanitized.
    // A type ` button ` came out as `button`, which the picked element does not have and other buttons do
    it('leaves out a type, a role, a class and a parent tag that sanitizing changes', async () => {
      const encoded = await ConfigurationEncoder.encode(storedSite('#prompt-input', {
        ...storedFingerprint,
        secondary: { tagName: 'textarea', type: ' button ', role: `textbox${' '.repeat(120)}x` },
        context: { ...storedFingerprint.context, parentTagName: ' div' },
        classPatterns: ['composer', ' send', `${'x'.repeat(80)}y`]
      }));

      const kept = (await ConfigurationEncoder.decode(encoded)).positioning?.fingerprint;
      expect(kept?.secondary).toEqual({ tagName: 'textarea' });
      expect(kept?.context).toEqual({ siblingIndex: 0, siblingCount: 1, depth: 4 });
      expect(kept?.classPatterns).toEqual(['composer']);
    });

    it('leaves out the whole fingerprint of a tag with a space, which no element has', async () => {
      const encoded = await ConfigurationEncoder.encode(storedSite('#prompt-input', { ...storedFingerprint, secondary: { tagName: ' textarea' } }));

      const decoded = await ConfigurationEncoder.decode(encoded);
      expect(decoded.positioning?.fingerprint).toBeUndefined();
      expect(decoded.positioning?.selector).toBe('#prompt-input');
    });

    // My-Prompt-Manager-j6ge: 1.3.0 to 2.0.1 escaped the punctuation of an id, not its spaces. The browser reads
    // the words after the first as tags, so the selector found nothing, and the code carried them
    it.each([
      ['a name', '#Jane Doe', 'Doe'],
      ['a name in lowercase', '#jane doe', 'doe'],
      ['words that are tags, then a name', '#Main section Doe', 'Doe'],
      ['a name after two spaces', '#Jane  Doe', 'Doe'],
      ['an e-mail address', `#Message ${EMAIL.replace(/[.@]/g, (character) => `\\${character}`)}`, 'jane'],
      ['an e-mail address with a dash, as the tag of a site\'s own element has', `#Message ${['jane\\.doe', 'team-notes\\.example'].join('\\@')}`, 'jane'],
      ['a name, the id starting with that space', '# Jane Doe', 'Doe'],
      ['one word, the id starting with that space', '# jane', 'jane'],
      ['a surname that is a tag of MathML too', '#Jane Mo', 'Mo']
    ])('leaves out a selector made of an id that holds a space, then %s', async (_name, selector, word) => {
      const encoded = await ConfigurationEncoder.encode(storedSite(selector, storedFingerprint));

      expect(decompressFromEncodedURIComponent(encoded)).not.toContain(word);
      const decoded = await ConfigurationEncoder.decode(encoded);
      expect(decoded.positioning?.selector).toBe('');
      expect(decoded.positioning?.fingerprint).toEqual(keptFingerprint);
    });

    it.each([
      '#chat textarea',
      '#chat TEXTAREA',
      '#chat my-editor textarea',
      '#chat > message',
      '#chat .composer textarea[data-testid = "send"]',
      '#chat:not(form .old) textarea',
      'message #chat, message textarea',
      '#chat svg path'
    ])('keeps %s, whose words after a space are tags of HTML, or follow no id', async (selector) => {
      const decoded = await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(storedSite(selector, storedFingerprint)));

      expect(decoded.positioning?.selector).toBe(selector);
    });

    // CodeRabbit on PR #953: the tags of SVG were those of an icon's drawing alone, so these were read as the rest of an id
    describe.each([['with a fingerprint', storedFingerprint], ['with no fingerprint', undefined]])('%s', (_name, fingerprint) => {
      it.each(['#chat svg text', '#chat svg ellipse', '#chat svg linearGradient stop', '#chat math mrow'])('keeps %s, a path to a tag of SVG or MathML', async (selector) => {
        const decoded = await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(storedSite(selector, fingerprint)));

        expect(decoded.positioning?.selector).toBe(selector);
      });
    });

    it('refuses to export a site whose only selector goes on after its id with a name', async () => {
      await expect(ConfigurationEncoder.encode(storedSite('#Jane Doe', undefined))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    // My-Prompt-Manager-j6ge: a new pick leaves such a label out; the code of a stored one keeps it, as it did. Without
    // it its button would be lost on a page that has not changed (docs/ELEMENT_PICKER_SECURITY.md, section 3)
    it('exports the labels and the class names of a stored pick as they are', async () => {
      const label = `Message ${EMAIL}`;
      const stored: ElementFingerprint = {
        ...storedFingerprint,
        primary: { ariaLabel: label },
        secondary: { tagName: 'textarea', role: 'textbox', placeholder: label },
        classPatterns: [OPAQUE, 'composer']
      };

      const { positioning } = await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(storedSite(`textarea.composer.${OPAQUE}`, stored)));

      expect(positioning?.selector).toBe(`textarea.composer.${OPAQUE}`);
      expect(positioning?.fingerprint).toMatchObject({ primary: stored.primary, secondary: stored.secondary, classPatterns: stored.classPatterns });
    });

    it('refuses to export a site whose only selector names such a value: there is nothing left to place the button by', async () => {
      await expect(ConfigurationEncoder.encode(storedSite('textarea[data-draft="hello"]', undefined))).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        message: 'positioning.selector: The CSS selector names a value taken from the page, such as a draft or an ID made for one visitor, which a configuration code never carries. Pick the element on the site with the Element picker instead.'
      });
    });

    // It threw "trim is not a function" before the message
    it.each([42, {}, ['#chat'], true, null])('asks for a selector or a pick when the stored selector is %j, not text', async (selector) => {
      await expect(ConfigurationEncoder.encode(storedSite(selector as unknown as string, undefined))).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        message: expect.stringContaining('Provide a CSS selector')
      });
    });

    it('asks for a selector or a pick when the site has neither', async () => {
      await expect(ConfigurationEncoder.encode(storedSite('  ', undefined))).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        message: expect.stringContaining('Provide a CSS selector')
      });
    });

    /** A configuration code as an earlier release made it, its checksum included */
    const codeOf = async (positioning: NonNullable<EncodedCustomSitePayloadV1['p']>): Promise<string> => {
      const payload: Omit<EncodedCustomSitePayloadV1, 'c'> = { v: '1.0', h: 'example.com', n: 'Example Site', p: positioning };
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalizePayloadForTest(payload)));
      const checksum = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
      return compressToEncodedURIComponent(JSON.stringify({ ...payload, c: checksum }));
    };

    it('decodes a code made before je37, checksum included, and keeps neither the page address nor the text', async () => {
      const decoded = await ConfigurationEncoder.decode(await codeOf({ pl: 'before', s: '#prompt-input', fp: storedFingerprint }));

      expectNoneOf(JSON.stringify(decoded));
      expect(decoded.positioning?.fingerprint).toEqual(keptFingerprint);
      expect(decoded.positioning?.selector).toBe('#prompt-input');
    });

    // My-Prompt-Manager-xecc: up to My-Prompt-Manager-79c8 Add Site took an element picked on another site's
    // page, so the address in the fingerprint could be of a site neither named nor chosen to be shared
    describe("picked on another site's page", () => {
      const ELSEWHERE = 'https://chat.example.org/c/42?draft=1';
      const pickedElsewhere: ElementFingerprint = {
        ...storedFingerprint,
        meta: { ...storedFingerprint.meta, url: ELSEWHERE }
      };
      const expectNothingOfElsewhere = (serialized: string) => {
        for (const value of [ELSEWHERE, 'chat.example.org', '/c/42', 'draft=1']) {
          expect(serialized, `holds "${value}"`).not.toContain(value);
        }
      };

      it('exported: the code emits no address of the other site, and what else the pick keeps', async () => {
        const encoded = await ConfigurationEncoder.encode(storedSite('#prompt-input', pickedElsewhere));

        expectNothingOfElsewhere(decompressFromEncodedURIComponent(encoded) ?? '');
        expect((await ConfigurationEncoder.decode(encoded)).positioning?.fingerprint).toEqual(keptFingerprint);
      });

      it('imported from a code made before je37: the address of the other site is dropped, and the rest of the fingerprint kept', async () => {
        const decoded = await ConfigurationEncoder.decode(await codeOf({ pl: 'before', s: '#prompt-input', fp: pickedElsewhere }));

        expect(decoded.hostname).toBe('example.com');
        expectNothingOfElsewhere(JSON.stringify(decoded));
        expect(decoded.positioning?.fingerprint).toEqual(keptFingerprint);
      });
    });

    // Releases up to 1.4.2 stored a selector and no fingerprint, and from 1.3.0 shared it so
    it('refuses to import a code holding only a selector that names a value a pick no longer keeps', async () => {
      const code = await codeOf({ pl: 'before', s: 'textarea[data-draft="hello"]' });

      await expect(ConfigurationEncoder.decode(code)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        message: expect.stringContaining('The CSS selector names a value taken from the page')
      });
    });

    it('imports a code holding only a selector that names values a pick keeps', async () => {
      const decoded = await ConfigurationEncoder.decode(await codeOf({ pl: 'before', s: 'textarea[data-testid="chat-input"]' }));

      expect(decoded.positioning?.selector).toBe('textarea[data-testid="chat-input"]');
    });

    // Review of je37: a run of `[` made the rule backtrack, 14.5 s for 32,000 of them
    it('refuses as unsafe, at once, a code whose selector is a run of 32,000 [', async () => {
      const code = await codeOf({ pl: 'before', s: '['.repeat(32_000), fp: storedFingerprint });

      await expect(ConfigurationEncoder.decode(code)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        message: expect.stringContaining('Selector contains unsafe characters or patterns')
      });
    });
  });

  // Found by the properties in configurationEncoder.property.test.ts. Before, a payload that is null, a
  // version that is not text, no checksum and a fingerprint without its attributes threw a TypeError; a
  // list and a number were refused as UNSUPPORTED_VERSION, whose message asks for a newer version
  describe('a code whose payload is not a configuration, refused with its own error', () => {
    const codeOf = (payload: unknown): string => compressToEncodedURIComponent(JSON.stringify(payload));

    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    it.each([
      ['null', null],
      ['a list', [{ v: '1.0' }]],
      ['a number', 5]
    ])('a payload that is %s: INVALID_FORMAT', async (_, payload) => {
      await expect(ConfigurationEncoder.decode(codeOf(payload))).rejects.toMatchObject({ code: 'INVALID_FORMAT' });
    });

    it('a version that is not text, which no message can name: UNSUPPORTED_VERSION', async () => {
      await expect(ConfigurationEncoder.decode(codeOf({ v: { toString: '' } }))).rejects.toMatchObject({
        code: 'UNSUPPORTED_VERSION',
        message: expect.stringContaining('(unknown)') as unknown
      });
    });

    it('no checksum: CHECKSUM_FAILED', async () => {
      await expect(ConfigurationEncoder.decode(codeOf({ v: '1.0', h: 'example.com', n: 'Example' }))).rejects.toMatchObject({
        code: 'CHECKSUM_FAILED'
      });
    });

    it('a fingerprint without its attributes: INVALID_FORMAT', async () => {
      const payload = { v: '1.0', h: 'example.com', n: 'Example', p: { pl: 'after', fp: { secondary: { tagName: 'div' } } }, c: '0' };
      await expect(ConfigurationEncoder.decode(codeOf(payload))).rejects.toBeInstanceOf(ConfigurationEncoderError);
      await expect(ConfigurationEncoder.decode(codeOf(payload))).rejects.toMatchObject({ code: 'INVALID_FORMAT' });
    });
  });

  // Found by the properties in configurationEncoder.property.test.ts: decoding cleans the configuration
  // again, which changed what a first cleaning had left
  describe('a code gives back the configuration it carried', () => {
    const roundTrip = async (site: CustomSite): Promise<void> => {
      const carried = ConfigurationEncoder.validate(site).sanitizedConfig;
      expect(await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(site))).toEqual(carried);
    };

    it('a description of spaces only: no description, before and after', async () => {
      const site: CustomSite = { ...baseCustomSite, positioning: { mode: 'custom', selector: '#prompt-input', placement: 'before', description: ' ' } };

      expect(ConfigurationEncoder.validate(site).sanitizedConfig.positioning?.description).toBeUndefined();
      await roundTrip(site);
    });

    it.each([
      ['a display name', 80, (text: string): CustomSite => ({ ...baseCustomSite, displayName: text })],
      [
        'a description',
        160,
        (text: string): CustomSite => ({ ...baseCustomSite, positioning: { mode: 'custom', selector: '#prompt-input', placement: 'before', description: text } })
      ]
    ])('%s cut at %i characters on a space: cut without the space', async (_, cut, siteWith) => {
      const site = siteWith(`${'x'.repeat(cut - 1)} tail`);
      const carried = ConfigurationEncoder.validate(site).sanitizedConfig;

      expect([carried.displayName, carried.positioning?.description]).toContain('x'.repeat(cut - 1));
      await roundTrip(site);
    });

    // My-Prompt-Manager-s8du: the cut fell between the two halves of an emoji, so the text ended in a lone
    // surrogate, which the person given the code saw as a broken character and Chrome stores as U+FFFD
    const cutTexts = (text: string): CustomSite => ({
      ...baseCustomSite,
      displayName: text,
      positioning: {
        mode: 'custom',
        selector: '#prompt-input',
        placement: 'before',
        description: text,
        fingerprint: {
          ...sampleFingerprint,
          secondary: { tagName: text, type: text, role: text },
          context: { parentTagName: text },
          classPatterns: [text]
        }
      }
    });

    it.each([
      ['a display name', 80, ({ displayName }: CustomSiteConfiguration) => displayName],
      ['a description', 160, ({ positioning }: CustomSiteConfiguration) => positioning?.description],
      ['a tag name', 40, ({ positioning }: CustomSiteConfiguration) => positioning?.fingerprint?.secondary.tagName]
    ])('%s whose character %i is the first half of an emoji: cut before the emoji', async (_, cut, textOf) => {
      const site = cutTexts(`${'x'.repeat(cut - 1)}\u{1F600} tail`);
      const decoded = textOf(await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(site)));

      expect(decoded).toBe('x'.repeat(cut - 1));
      // encodeURIComponent throws on a lone surrogate
      expect(() => encodeURIComponent(decoded ?? '')).not.toThrow();
      await roundTrip(site);
    });

    // My-Prompt-Manager-j6ge: these were cut as well, and the page's own value is never the cut one
    it('a type, a role, a parent tag and a class over their length are left out, never cut', async () => {
      const site = cutTexts(`${'x'.repeat(119)}\u{1F600} tail`);
      const { positioning } = await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(site));

      expect(positioning?.fingerprint?.secondary).toEqual({ tagName: 'x'.repeat(40) });
      expect(positioning?.fingerprint?.context).toEqual({});
      expect(positioning?.fingerprint).not.toHaveProperty('classPatterns');
      await roundTrip(site);
    });

    it('an emoji that ends where the text is cut is kept whole', async () => {
      const decoded = await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(cutTexts(`${'x'.repeat(78)}\u{1F600} tail`)));

      expect(decoded.displayName).toBe(`${'x'.repeat(78)}\u{1F600}`);
    });
  });

  // My-Prompt-Manager-w52f, ADR-001 "Custom site names": a code from someone else could show a name reversed
  // (U+202E) or hide text in it
  describe('a display name and a description hold no Hidden character', () => {
    const siteNamed = (displayName: string, description: string): CustomSite => ({
      ...baseCustomSite,
      displayName,
      positioning: { mode: 'custom', selector: '#prompt-input', placement: 'before', description }
    });
    const exported = async (site: CustomSite): Promise<EncodedCustomSitePayloadV1> =>
      JSON.parse(decompressFromEncodedURIComponent(await ConfigurationEncoder.encode(site)) ?? '') as EncodedCustomSitePayloadV1;

    it('exported from a site stored with some: the code holds none', async () => {
      const payload = await exported(siteNamed('\u202EExample\u200B site ', '\uFEFFBy the\u2066 composer'));

      expect(payload.n).toBe('Example site');
      expect(payload.p?.d).toBe('By the composer');
    });

    it('the characters Admission keeps stay: joiners, direction marks and the flags made of tag characters', () => {
      const kept = '\u{1F469}\u200D\u{1F4BB} \u200Fא \u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';

      expect(ConfigurationEncoder.validate(siteNamed(kept, kept)).sanitizedConfig).toMatchObject({
        displayName: kept,
        positioning: { description: kept }
      });
    });

    it('a name that holds nothing else is none, and refused as such; a description, none', () => {
      const { isValid, issues, sanitizedConfig } = ConfigurationEncoder.validate(siteNamed('\u200B \u202E', '\u200B'));

      expect(isValid).toBe(false);
      expect(issues).toEqual([expect.objectContaining({ field: 'displayName' })]);
      expect(sanitizedConfig.positioning?.description).toBeUndefined();
    });

    // The flag of England is a black flag and six tag characters: cut among them, those left are Hidden
    // characters, which the decoding removed, giving back another name than the code carried
    it.each([1, 3, 13])('a flag made of tag characters, %i of its 14 units past the cut: the tag characters left are removed too', async (past) => {
      const england = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
      const text = (length: number) => `${'x'.repeat(length - england.length + past)}${england}`;
      const site = siteNamed(text(80), text(160));
      const carried = ConfigurationEncoder.validate(site).sanitizedConfig;

      // Past the cut by 13 units, half of the black flag is too, and it is left out whole
      expect(carried.displayName).toMatch(past === 13 ? /^x+$/ : /^x+\u{1F3F4}$/u);
      expect(carried.positioning?.description).toMatch(past === 13 ? /^x+$/ : /^x+\u{1F3F4}$/u);
      expect(await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(site))).toEqual(carried);
    });

    // Removed before the cut, so a run of them takes no room from the name
    it('Hidden characters do not count toward the length the name is cut at', () => {
      const { sanitizedConfig } = ConfigurationEncoder.validate(siteNamed(`${'\u200B'.repeat(80)}Example`, 'x'));

      expect(sanitizedConfig.displayName).toBe('Example');
    });
  });

  // My-Prompt-Manager-13zv: the cleaning gave back DOMPurify's HTML, so text holding a "<" came back
  // with its tags removed and its "&", "<" and ">" as entities ("Tom &amp; Jerry &lt;3"). The popup
  // showed and stored it so; the content script compared the fingerprint's text with the page's and
  // found nothing
  describe('text from a configuration code stays text, as typed', () => {
    const roundTrip = async (site: CustomSite): Promise<CustomSiteConfiguration> =>
      ConfigurationEncoder.decode(await ConfigurationEncoder.encode(site));

    it('a display name and a description holding "&", "<" and ">" come back as typed', async () => {
      const decoded = await roundTrip({
        ...baseCustomSite,
        displayName: 'Tom & Jerry <3',
        positioning: { mode: 'custom', selector: '#prompt-input', placement: 'before', description: 'Q&A <beta>' }
      });

      expect(decoded.displayName).toBe('Tom & Jerry <3');
      expect(decoded.positioning?.description).toBe('Q&A <beta>');
    });

    // Since My-Prompt-Manager-je37 a code keeps of a fingerprint only what a pick keeps
    // (src/utils/pickedValues.ts): the labels, as the page wrote them; an id, a parent id, the element's
    // text and the other attributes here are not identifiers a pick keeps, and are left out
    it('the texts of a fingerprint come back as the page has them, so the content script still finds the element', async () => {
      const fingerprint: ElementFingerprint = {
        ...sampleFingerprint,
        primary: { id: 'a&b<c>', ariaLabel: 'Send <Ctrl+Enter>' },
        secondary: { tagName: 'textarea', placeholder: 'Ask <anything> & more' },
        content: { textContent: 'if a < b && b > c' },
        context: { parentId: 'x<y' },
        attributes: { 'data-hint': '<b>bold</b>', 'aria-describedby': 'tip&nbsp;1' },
        classPatterns: ['input']
      };

      const decoded = await roundTrip({ ...baseCustomSite, positioning: { mode: 'custom', fingerprint, placement: 'after' } });

      expect(decoded.positioning?.fingerprint).toEqual({
        ...fingerprint,
        primary: { ariaLabel: 'Send <Ctrl+Enter>' },
        content: {},
        context: {},
        attributes: {}
      });
    });

    // The finding of the ticket: DOMPurify gives back text with no "<" as it is, so the picker's path
    // selectors, whose child combinators hold a ">", came through unchanged
    it('a selector with child combinators comes back as the Element picker wrote it', async () => {
      const selector = 'main > div:nth-of-type(2) > textarea';
      const decoded = await roundTrip({ ...baseCustomSite, positioning: { mode: 'custom', selector, placement: 'after' } });

      expect(decoded.positioning?.selector).toBe(selector);
    });

    // A selector of the Element picker holding "<" came back without it: "#a\<b" as "#a\", which no
    // browser parses, and a data attribute's value without its tag. Since My-Prompt-Manager-je37 a code
    // leaves out a selector that names an id or a data- value a pick does not keep, as "a<b" and
    // "Ask <anything>" in data-placeholder ('a Custom site picked before je37', above). These two hold
    // their "<" where a code keeps it (selectorKeepsOnlyKeptValues): escaped in a class, which it does not
    // read, and quoted in a placeholder, a label it keeps
    it.each([
      ['a class with "<", escaped', 'textarea.a\\<b'],
      ['a placeholder whose quoted value holds a tag', 'textarea[placeholder="Ask <anything>"]']
    ])('a selector holding "<" in a value comes back unchanged: %s', async (_, selector) => {
      const decoded = await roundTrip({ ...baseCustomSite, positioning: { mode: 'custom', selector, placement: 'after' } });

      expect(decoded.positioning?.selector).toBe(selector);
    });

    it.each([
      ['a tag', '<img src=x>'],
      ['a "<" between two selectors', 'div<p'],
      ['a "<" in a value whose quote never closes', 'p[title="a<b]'],
      // A quote in a comment or an unquoted url() opens no quoted value for the browser
      ['a "<" between quotes in comments', 'p/*"*/<img src=x>/*"*/'],
      ['a "<" after a quote in an unquoted url()', 'p url(a")<img src=x>"']
    ])('a selector holding a bare "<" is refused, never shared changed: %s', async (_, selector) => {
      await expect(
        ConfigurationEncoder.encode({ ...baseCustomSite, positioning: { mode: 'custom', selector, placement: 'after' } })
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('positioning.selector') as unknown });
    });

    it('a stored description that is not text is none, and the site is still shared', async () => {
      const site: CustomSite = {
        ...baseCustomSite,
        positioning: { mode: 'custom', selector: '#prompt-input', placement: 'before', description: 5 as unknown as string }
      };

      const decoded = await roundTrip(site);

      expect(decoded.positioning?.description).toBeUndefined();
      expect(decoded.positioning?.selector).toBe('#prompt-input');
    });

    // My-Prompt-Manager-t917: the selector was trimmed as text is, of U+00A0 and the other spaces of
    // Unicode too, which the browser reads as part of a name: `.composer` then U+00A0, a class of its
    // own, came back as `.composer`, another element's
    it('a selector is trimmed of the whitespace of CSS only: a U+00A0 at its end stays', async () => {
      const decoded = await roundTrip({
        ...baseCustomSite,
        positioning: { mode: 'custom', selector: ' \t\n\r\f.composer\u00A0\f\r\n\t ', placement: 'after' }
      });

      expect(decoded.positioning?.selector).toBe('.composer\u00A0');
    });

    it('a selector of spaces alone, U+00A0 among them, is none, as when it is empty', () => {
      const { sanitizedConfig } = ConfigurationEncoder.validate({
        hostname: 'example.com',
        displayName: 'Example Site',
        positioning: { mode: 'custom', selector: '\u00A0 \u3000', placement: 'after', fingerprint: sampleFingerprint }
      });

      expect(sanitizedConfig.positioning?.selector).toBe('');
    });

    // My-Prompt-Manager-t917: the regular expression that trimmed the selector's end retried from each space
    // of a run that something follows, so its time grew with the square of the length (10.7 s for "a",
    // 80,000 spaces and "b"), and an imported code reaches the trim before the selector's length is checked
    it('a selector of 10,000 spaces between two letters costs no more to clean than one of 10,000 letters', async () => {
      const clean = (selector: string): string | undefined =>
        ConfigurationEncoder.validate({
          hostname: 'example.com',
          displayName: 'Example Site',
          positioning: { mode: 'custom', selector: ` \t${selector}\f\n`, placement: 'after', fingerprint: sampleFingerprint }
        }).sanitizedConfig.positioning?.selector;
      const spaces = `a${' '.repeat(10_000)}b`;
      const letters = 'a'.repeat(spaces.length);

      expect(clean(spaces)).toBe(spaces);
      // 0.97 to 1.01 at loads of 24 to 38 on 10 cores; 7,900 to 8,200 with that regular expression
      await expectCostRatioUnder(20, () => clean(spaces), () => clean(letters));
    });
  });

  // My-Prompt-Manager-b9sb: after 13zv, a selector holding "/*" or "url(" anywhere, or "on", letters and
  // "=" anywhere, data-content= or a value's "conversation=" included, was refused, though the browser
  // reads no comment, no url() and no event handler in it: the Custom site's code could not be exported,
  // and a code of it was refused at import. An id holding a script word, its punctuation escaped as the
  // picker escaped it, names an element and runs nothing, and a placeholder holding "behavior:" is a
  // value no browser reads as CSS. Release 2.0.1 exported the url(), "/*", id and "behavior:" rows (its
  // own patterns refused on…= and "behaviour:"). My-Prompt-Manager-t917: after b9sb, a path through a
  // custom element whose name ends in "behavior" (`x-behavior:nth-of-type(2)`), and a placeholder holding
  // a "<" then "month=", were refused too; 2.0.1 exported the paths. A name that ends with U+00A0 lost it
  // to the trim, the code naming another element
  describe('a selector whose "/*", "url(", "on…=" or script word the browser reads as none', () => {
    /** Where a code keeps the selector (selectorKeepsOnlyKeptValues): a value a pick keeps, a label or a comment */
    const KEPT_SELECTORS = [
      'div[data-component="composer"]',
      'div[aria-controls="composer"]',
      'textarea[placeholder="/files/*"]',
      'textarea[aria-label="url(x)"]',
      'textarea[aria-label="/c?conversation=1"]',
      'textarea[placeholder="Expected behavior: it works"]',
      'textarea[placeholder="Expected behaviour: it works"]',
      'main /* the composer */ textarea',
      'main /* box #1, the [big] one */ textarea',
      ':is(textarea,url(#1))',
      'x-behavior:nth-of-type(2) > textarea',
      'main > chat-behavior:nth-of-type(2) > div > textarea',
      'my-behavior:nth-child(2)',
      'behavior:nth-of-type(2) > textarea',
      '.x-\\[url\\(\\/a\\.png\\)\\] [placeholder="Expected behavior: it works"]',
      'textarea[placeholder="Use < 1 and month=12"]',
      // Refused by every Release up to My-Prompt-Manager-e4wq
      'textarea[placeholder="Ask about JavaScript: closures"]',
      '[placeholder="Type an expression (2+2)"]',
      'textarea[aria-label="VBScript: a macro"]',
      'textarea[placeholder="Ask about `code`"]',
      'x-javascript:nth-of-type(2) > textarea',
      'main > chat-vbscript:nth-of-type(2) > div > textarea',
      '.composer\u00A0'
    ];

    /**
     * What a pick wrote before My-Prompt-Manager-je37: each names an id or a data- value a pick no longer
     * keeps, so a code leaves it out and carries the fingerprint alone, which may be too weak to find the
     * element: the button is then on the chat box (docs/ELEMENT_PICKER_SECURITY.md, section 3)
     */
    const SELECTORS_LEFT_OUT = [
      'textarea[data-placeholder="/api/*"]',
      'textarea[data-placeholder="url(x)"]',
      '#curl\\(1\\)',
      'div[data-content="composer"]',
      '#javascript\\:void\\(0\\)',
      '#vbscript\\:main',
      '#expression\\(x\\)',
      '#behaviour\\:x',
      'div[data-href="/c?conversation=1"]',
      'div[data-q="month=12"]',
      'textarea[data-placeholder="Expected behavior: it works"]',
      'textarea[data-placeholder="Expected behaviour: it works"]',
      'textarea[data-placeholder="Use < 1 and month=12"]',
      'textarea[data-placeholder="Ask about JavaScript: closures"]',
      '#curl\\(1\\)\u00A0'
    ];

    /**
     * A code as Release 2.0.1 writes one, made without the encoder: version 1.0, the checksum the first
     * 16 hex digits of the SHA-256 of the canonical payload
     */
    const codeAsReleasesWriteIt = async (selector: string, fingerprint?: ElementFingerprint): Promise<string> => {
      const payload: Omit<EncodedCustomSitePayloadV1, 'c'> = {
        v: '1.0',
        h: 'example.com',
        n: 'Example Site',
        p: { s: selector, pl: 'after', ...(fingerprint && { fp: fingerprint }) }
      };
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalizePayloadForTest(payload)));
      const checksum = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
      return compressToEncodedURIComponent(JSON.stringify({ ...payload, c: checksum }));
    };

    /** A fingerprint a pick stored with its selector, holding only what a code keeps */
    const fingerprint: ElementFingerprint = {
      primary: { ariaLabel: 'Write a message' },
      secondary: { tagName: 'textarea' },
      content: {},
      context: {},
      attributes: {},
      meta: { generatedAt: 1_760_000_000_000, confidence: 'high' }
    };

    it.each(KEPT_SELECTORS)('exported, then imported: %s', async (selector) => {
      const code = await ConfigurationEncoder.encode({ ...baseCustomSite, positioning: { mode: 'custom', selector, placement: 'after' } });

      expect((await ConfigurationEncoder.decode(code)).positioning?.selector).toBe(selector);
    });

    it.each(KEPT_SELECTORS)('imported from a code in the form an earlier Release writes: %s', async (selector) => {
      const decoded = await ConfigurationEncoder.decode(await codeAsReleasesWriteIt(selector));

      expect(decoded).toEqual({
        hostname: 'example.com',
        displayName: 'Example Site',
        positioning: { mode: 'custom', selector, placement: 'after' }
      });
    });

    it.each(SELECTORS_LEFT_OUT)('exported without it, and with its fingerprint: %s', async (selector) => {
      const code = await ConfigurationEncoder.encode({ ...baseCustomSite, positioning: { mode: 'custom', selector, placement: 'after', fingerprint } });

      expect((await ConfigurationEncoder.decode(code)).positioning).toEqual({ mode: 'custom', selector: '', placement: 'after', fingerprint });
    });

    it.each(SELECTORS_LEFT_OUT)('imported without it, and with its fingerprint, from a code in the form an earlier Release writes: %s', async (selector) => {
      const decoded = await ConfigurationEncoder.decode(await codeAsReleasesWriteIt(selector, fingerprint));

      expect(decoded).toEqual({
        hostname: 'example.com',
        displayName: 'Example Site',
        positioning: { mode: 'custom', selector: '', placement: 'after', fingerprint }
      });
    });
  });
});
