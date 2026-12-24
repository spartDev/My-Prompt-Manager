# Security Configuration

## Overview

Basic security measures for prompt sharing. Since this is the first shared data feature in the extension, we keep it simple and practical.

## Why Minimal Security?

1. **Chrome auto-updates** - All users get security fixes automatically
2. **First shared feature** - No legacy compatibility concerns
3. **User-to-user sharing** - Not accepting untrusted external data
4. **Offline processing** - All encoding/decoding happens locally

## Core Security Principles

1. **Input validation** - Enforce size limits
2. **No sanitization** - Prompt text is Verbatim: shown as React text, never through an HTML sink
3. **Data integrity** - Checksum to detect corruption
4. **Simple = Secure** - Less code = fewer vulnerabilities

## Text Handling

No text field is sanitized or escaped: Prompt text is Verbatim (`docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md`). Encoding carries the title, content and category exactly as given, and decoding only parses. Admission (`src/services/promptAdmission.ts`) removes Hidden characters, trims the title and the Category name and checks the lengths when the decoded Prompt is saved.

## Size Limits

```typescript
export const SIZE_LIMITS = {
  TITLE_MAX: 100,
  CONTENT_MAX: 20_000,    // PROMPT_LIMITS.content
  CATEGORY_MAX: 50,
  ENCODED_MAX: 50_000,    // ~50KB (clipboard limit safety)
} as const;

function validatePrompt(data: SharedPromptData): void {
  if (!data.title?.trim()) {
    throw new Error('Title is required');
  }
  if (!data.content?.trim()) {
    throw new Error('Content is required');
  }
  if (!data.category?.trim()) {
    throw new Error('Category is required');
  }

  if (data.title.length > SIZE_LIMITS.TITLE_MAX) {
    throw new Error(`Title too long (max ${SIZE_LIMITS.TITLE_MAX} chars)`);
  }
  if (data.content.length > SIZE_LIMITS.CONTENT_MAX) {
    throw new Error(`Content too long (max ${SIZE_LIMITS.CONTENT_MAX} chars)`);
  }
  if (data.category.length > SIZE_LIMITS.CATEGORY_MAX) {
    throw new Error(`Category too long (max ${SIZE_LIMITS.CATEGORY_MAX} chars)`);
  }
}
```

## Checksum (Data Integrity)

Simple hash to detect accidental corruption (copy/paste errors, truncation):

```typescript
// Same algorithm as ConfigurationEncoder (consistency)
function calculateChecksum(data: string): string {
  let hash = 0;
  for (let i = 0; i < data.length; i++) {
    const char = data.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}

function verifyChecksum(data: string, expected: string): void {
  if (calculateChecksum(data) !== expected) {
    throw new Error('Sharing code appears corrupted');
  }
}
```

## Complete Encode/Decode

```typescript
interface EncodedPromptPayload {
  v: '1.0';         // version
  t: string;        // title
  c: string;        // content
  cat: string;      // category
  cs: string;       // checksum
}

export function encode(prompt: Prompt): string {
  // 1. Create payload, text as given: Admission already checked it, or checks it when the Prompt is saved
  const payload: EncodedPromptPayload = {
    v: '1.0',
    t: prompt.title,
    c: prompt.content,
    cat: prompt.category,
    cs: calculateChecksum(`${prompt.title}|${prompt.content}|${prompt.category}`)
  };

  // 2. Compress
  const encoded = LZString.compressToEncodedURIComponent(JSON.stringify(payload));

  // 3. Check size
  if (encoded.length > SIZE_LIMITS.ENCODED_MAX) {
    throw new Error('Prompt too large to share');
  }

  return encoded;
}

export function decode(encoded: string): SharedPromptData {
  // 1. Decompress
  const json = LZString.decompressFromEncodedURIComponent(encoded);
  if (!json) throw new Error('Invalid sharing code');

  // 2. Parse
  const payload = JSON.parse(json) as EncodedPromptPayload;

  // 3. Verify version
  if (payload.v !== '1.0') {
    throw new Error(`Unsupported version: ${payload.v}`);
  }

  // 4. Verify checksum
  verifyChecksum(`${payload.t}|${payload.c}|${payload.cat}`, payload.cs);

  // 5. Return the text as encoded; Admission checks it when the Prompt is saved
  return {
    title: payload.t,
    content: payload.c,
    category: payload.cat,
  };
}
```

## Testing

```typescript
describe('PromptEncoder Security', () => {
  it('should keep HTML as text', () => {
    const prompt = { title: '<script>bad</script>Good', content: 'Test', category: 'Cat' };
    const encoded = encode(prompt);
    const decoded = decode(encoded);
    expect(decoded.title).toBe('<script>bad</script>Good');  // Verbatim
  });

  it('should reject oversized prompts', () => {
    const huge = { title: 'A', content: 'x'.repeat(20_001), category: 'Cat' };
    expect(() => encode(huge)).toThrow('too long');
  });

  it('should detect corrupted data', () => {
    const valid = encode({ title: 'Test', content: 'Content', category: 'Cat' });
    const corrupted = valid.slice(0, -5);  // Truncate
    expect(() => decode(corrupted)).toThrow();
  });

  it('should reject empty fields', () => {
    const empty = { title: '', content: 'Test', category: 'Cat' };
    expect(() => encode(empty)).toThrow('required');
  });
});
```
