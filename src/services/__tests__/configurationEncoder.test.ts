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
    content: {
      textHash: 'abc123'
    },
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
      url: 'https://example.com/chat',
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

      expect(decoded.positioning?.fingerprint).toEqual(fingerprint);
    });

    // The finding of the ticket: DOMPurify gives back text with no "<" as it is, so the picker's path
    // selectors, whose child combinators hold a ">", came through unchanged
    it('a selector with child combinators comes back as the Element picker wrote it', async () => {
      const selector = 'main > div:nth-of-type(2) > textarea';
      const decoded = await roundTrip({ ...baseCustomSite, positioning: { mode: 'custom', selector, placement: 'after' } });

      expect(decoded.positioning?.selector).toBe(selector);
    });

    // A selector of the Element picker holding "<" came back without it: "#a\<b" as "#a\", which no
    // browser parses, and a data attribute's value without its tag
    it.each([
      ['an id with "<", escaped as the Element picker writes it', '#a\\<b'],
      ['a data attribute whose quoted value holds a tag', 'textarea[data-placeholder="Ask <anything>"]']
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
    // Unicode too, which the browser reads as part of a name: `#curl\(1\)` then U+00A0, the Element
    // picker's selector of the id `curl(1)` then U+00A0, came back as `#curl\(1\)`, another element's
    it('a selector is trimmed of the whitespace of CSS only: a U+00A0 at its end stays', async () => {
      const decoded = await roundTrip({
        ...baseCustomSite,
        positioning: { mode: 'custom', selector: ' \t\n\r\f#curl\\(1\\)\u00A0\f\r\n\t ', placement: 'after' }
      });

      expect(decoded.positioning?.selector).toBe('#curl\\(1\\)\u00A0');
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
  // picker escapes it, names an element and runs nothing, and a placeholder holding "behavior:" is a
  // value no browser reads as CSS. Release 2.0.1 exported the url(), "/*", id and "behavior:" rows (its
  // own patterns refused on…= and "behaviour:"). My-Prompt-Manager-t917: after b9sb, a path through a
  // custom element whose name ends in "behavior" (`x-behavior:nth-of-type(2)`), and a placeholder holding
  // a "<" then "month=", were refused too; 2.0.1 exported the paths. An id that ends with U+00A0 lost it to
  // the trim, the code naming another element
  describe('a selector the Element picker writes travels in a code as written', () => {
    const PICKER_SELECTORS = [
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
      'x-behavior:nth-of-type(2) > textarea',
      'main > chat-behavior:nth-of-type(2) > div > textarea',
      'my-behavior:nth-child(2)',
      'behavior:nth-of-type(2) > textarea',
      'textarea[data-placeholder="Use < 1 and month=12"]',
      '#curl\\(1\\)\u00A0'
    ];

    /**
     * A code as Release 2.0.1 writes one, made without the encoder: version 1.0, the checksum the first
     * 16 hex digits of the SHA-256 of the canonical payload
     */
    const codeAsReleasesWriteIt = async (selector: string): Promise<string> => {
      const payload: Omit<EncodedCustomSitePayloadV1, 'c'> = { v: '1.0', h: 'example.com', n: 'Example Site', p: { s: selector, pl: 'after' } };
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalizePayloadForTest(payload)));
      const checksum = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
      return compressToEncodedURIComponent(JSON.stringify({ ...payload, c: checksum }));
    };

    it.each(PICKER_SELECTORS)('exported, then imported: %s', async (selector) => {
      const code = await ConfigurationEncoder.encode({ ...baseCustomSite, positioning: { mode: 'custom', selector, placement: 'after' } });

      expect((await ConfigurationEncoder.decode(code)).positioning?.selector).toBe(selector);
    });

    it.each(PICKER_SELECTORS)('imported from a code in the form an earlier Release writes: %s', async (selector) => {
      const decoded = await ConfigurationEncoder.decode(await codeAsReleasesWriteIt(selector));

      expect(decoded).toEqual({
        hostname: 'example.com',
        displayName: 'Example Site',
        positioning: { mode: 'custom', selector, placement: 'after' }
      });
    });
  });
});
