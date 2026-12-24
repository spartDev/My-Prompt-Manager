# Robust Element Identification System - Design Document

## Problem Statement

Current selector generation (`div > div > div:nth-of-type(1) > button`) is **extremely fragile**:

❌ **Breaks when**:
- DOM structure changes
- Elements are added/removed
- Content loads dynamically
- Page updates UI
- A/B testing changes layout

❌ **Result**: Icon appears in wrong location or not at all

---

## Solution: Multi-Attribute Element Fingerprinting

Instead of relying on brittle CSS selectors, we create a **unique fingerprint** for each element using multiple stable attributes.

### Core Concept

```typescript
// BEFORE: Brittle selector
{
  selector: "div > div > div:nth-of-type(1) > button"
}

// AFTER: Robust fingerprint
{
  fingerprint: {
    // Primary identifiers (most stable)
    id: "submit-btn",
    dataTestId: "checkout-submit",
    ariaLabel: "Submit order",
    
    // Secondary identifiers
    tagName: "button",
    type: "submit",
    role: "button",
    
    // No text content, no page address: they can be the user's (ticket My-Prompt-Manager-je37)
    
    // Structural context (for disambiguation)
    parentId: "checkout-form",
    siblingCount: 3,
    siblingIndex: 2,
    
    // Attribute patterns
    classPatterns: ["btn", "primary"], // Stable class keywords
    stableAttributes: {
      "data-qa": "checkout-submit",
      "aria-haspopup": "false"
    }
  },
  
  // Fallback selector (only used if fingerprint fails)
  fallbackSelector: "#submit-btn"
}
```

---

## Architecture

### 1. Element Fingerprinting Algorithm

**Priority Order**:
1. **ID** (most stable)
2. **Test ids** (`data-testid`, `data-id`, and the other test-id attributes of `keepsAttribute`)
3. **ARIA attributes** (`aria-label`; another `aria-*` when it holds an ARIA token or element ids)
4. **Name attribute**
5. **Type attribute**
6. **Role attribute**
7. **Text content**: no longer kept (ticket My-Prompt-Manager-je37), as a chat box's text is the user's draft. A fingerprint stored before holds its first 50 characters, which the matcher still scores
8. **Stable class patterns** (semantic classes like `btn-primary`, not `css-xyz123`, nor a class made of a token)
9. **Parent context** (parent ID, parent `data-testid`)
10. **Sibling context** (position among same-type siblings)

A value is kept only as `src/utils/pickedValues.ts` says: an id shaped as an identifier, never a UUID or an e-mail address, nor a token unless it has the identifier's shape, up to 48 characters, each of its parts, between `-` or `_`, up to 24 characters and a lowercase word, words in camelCase or two to five capitals, with up to three digits after it, or a number of up to three digits (`deadbeef123` and `cafe-123` are kept; [ELEMENT_PICKER_SECURITY.md](./ELEMENT_PICKER_SECURITY.md), section 3), and the other attributes from an allow-list. A new pick leaves out a label that holds an e-mail address or a card number, and a class made of a token of 16 hexadecimal digits or more, a UUID or a card number (My-Prompt-Manager-j6ge). `meta.confidence` is worked out from the values kept, never from those left out; nothing that finds the element reads it. The list, and what happens to a fingerprint stored before it: [ELEMENT_PICKER_SECURITY.md](./ELEMENT_PICKER_SECURITY.md), section 3.

### 2. Fingerprint Structure

```typescript
interface ElementFingerprint {
  // Primary identifiers (high confidence)
  primary: {
    id?: string;
    dataTestId?: string;
    dataId?: string;
    name?: string;
    ariaLabel?: string;
  };
  
  // Secondary identifiers (medium confidence)
  secondary: {
    tagName: string;
    type?: string;
    role?: string;
    placeholder?: string;
  };
  
  // Content-based: empty since ticket My-Prompt-Manager-je37, as the text can be the user's draft.
  // A fingerprint stored before can hold them; a configuration code never does
  content: {
    textContent?: string; // Normalized, trimmed, first 50 chars
    textHash?: string; // Short hash for quick comparison
  };
  
  // Structural context (for disambiguation)
  context: {
    parentId?: string;
    parentDataTestId?: string;
    parentTagName?: string;
    siblingIndex?: number; // Position among same-type siblings
    siblingCount?: number; // Total same-type siblings
    depth?: number; // Depth in DOM tree
  };
  
  // Other attributes: test ids, switches and ARIA tokens (keepsAttribute, src/utils/pickedValues.ts)
  attributes: {
    [key: string]: string;
  };
  
  // Class patterns (semantic only)
  classPatterns?: string[]; // e.g., ["button", "primary", "submit"]
  
  // Metadata
  meta: {
    generatedAt: number; // Timestamp
    url?: string; // Not kept since ticket My-Prompt-Manager-je37; a fingerprint stored before can hold the page's address
    confidence: 'high' | 'medium' | 'low'; // How unique is this fingerprint
  };
}
```

### 3. Element Matching Algorithm

**Scoring System**:

```typescript
// Scoring weights
const WEIGHTS = {
  // Primary identifiers (15+ points each)
  id: 20,
  dataTestId: 18,
  dataId: 16,
  name: 15,
  ariaLabel: 15,
  
  // Secondary identifiers (5-10 points)
  tagName: 5, // Must match
  type: 10,
  role: 8,
  placeholder: 7,
  
  // Content (3-8 points)
  textContent: 8,
  textHash: 5,
  
  // Context (2-6 points)
  parentId: 6,
  parentDataTestId: 5,
  siblingIndexMatch: 3,
  siblingCountMatch: 2,
  
  // Attributes (3-5 points each)
  stableAttribute: 5,
  
  // Class patterns (1-3 points)
  classPattern: 2
};

// Matching threshold
const MIN_CONFIDENCE_SCORE = 30; // Minimum score to consider a match
const HIGH_CONFIDENCE_SCORE = 50; // High confidence match
```

**Matching Flow**:

```
1. Find all elements matching tag name
2. For each candidate:
   a. Score based on primary identifiers
   b. Score based on secondary identifiers
   c. Score based on content
   d. Score based on context
   e. Score based on attributes
3. Return element with highest score (if >= threshold), unless another element scores as high, or
   would with the place among siblings set aside: the fingerprint keeps no text that would tell twins
   apart, and a page can reorder siblings. Then the selector stored with the pick decides among those
   that score highest, or there is no match (section "Multiple Matches")
4. If no match, try fallback selector
5. If still no match, return null
```

---

## Implementation Plan

### Phase 1: Create Fingerprinting Module

**File**: `src/content/utils/element-fingerprint.ts`

```typescript
export interface ElementFingerprint {
  // ... (structure above)
}

export class ElementFingerprintGenerator {
  /**
   * Generate a unique fingerprint for an element
   */
  generate(element: HTMLElement): ElementFingerprint {
    // Implementation
  }
  
  /**
   * Find element by fingerprint
   */
  findElement(
    fingerprint: ElementFingerprint,
    selector?: string,
    customSiteField?: HTMLElement
  ): HTMLElement | null {
    // Implementation
  }
  
  /**
   * Calculate match score between element and fingerprint
   */
  private calculateMatchScore(
    element: HTMLElement,
    fingerprint: ElementFingerprint
  ): number {
    // Implementation
  }
}
```

### Phase 2: Update Element Picker

**File**: `src/content/modules/element-picker.ts`

Replace `generateSelector()` with `generateFingerprint()`:

```typescript
private generateFingerprint(element: Element): ElementFingerprint {
  const generator = new ElementFingerprintGenerator();
  return generator.generate(element as HTMLElement);
}

// When element is selected
const fingerprint = this.generateFingerprint(this.currentElement);

// Send to background
chrome.runtime.sendMessage({
  type: 'ELEMENT_SELECTED',
  data: {
    fingerprint,
    fallbackSelector: this.generateSelector(this.currentElement), // Keep as backup
    elementType: this.currentElement.tagName.toLowerCase(),
    hostname: window.location.hostname
  }
});
```

### Phase 3: Update Storage Schema

**File**: `src/types/index.ts` (`CustomSite['positioning']`, read and written by `src/services/storage.ts`)

```typescript
export interface CustomSitePositioning {
  placement: 'before' | 'after' | 'inside-start' | 'inside-end';
  offset: { x: number; y: number };
  zIndex?: number;
  
  // OLD: selector: string;
  // NEW: fingerprint + fallback
  fingerprint?: ElementFingerprint;
  fallbackSelector?: string; // Legacy/fallback only
  
  // For migration
  anchorId?: string;
  signature?: ElementSignature;
}
```

### Phase 4: Update Injector

**File**: `src/content/core/injector.ts`

Replace element finding logic:

```typescript
// OLD:
const customSelector = customConfig.positioning.selector;
const referenceElement = document.querySelector(customSelector);

// NEW:
const { fingerprint, fallbackSelector } = customConfig.positioning;

let referenceElement: HTMLElement | null = null;

if (fingerprint) {
  const generator = new ElementFingerprintGenerator();
  referenceElement = generator.findElement(fingerprint, fallbackSelector);
  
  if (!referenceElement && fallbackSelector) {
    debug('Fingerprint match failed, trying fallback selector');
    referenceElement = document.querySelector(fallbackSelector);
  }
} else if (fallbackSelector) {
  // Legacy support
  referenceElement = document.querySelector(fallbackSelector);
}

if (referenceElement) {
  // Position icon
}
```

---

## Comparison: Old vs New

### Example: Submit Button

**Old System**:
```typescript
{
  selector: "div > div.container > div:nth-of-type(2) > form > div.actions > button:nth-of-type(1)"
}
```

**Problems**:
- ❌ Breaks if `.container` class changes
- ❌ Breaks if order of divs changes
- ❌ Breaks if form structure changes
- ❌ Breaks if another button is added before it

**New System**:
```typescript
{
  fingerprint: {
    primary: {
      id: "submit-order-btn",
      dataTestId: "checkout-submit",
      ariaLabel: "Submit order"
    },
    secondary: {
      tagName: "button",
      type: "submit",
      role: "button"
    },
    content: {},
    context: {
      parentId: "payment-form",
      siblingIndex: 0,
      siblingCount: 2
    },
    attributes: {
      "data-qa": "submit-payment"
    }
  },
  fallbackSelector: "#submit-order-btn"
}
```

**Benefits**:
- ✅ Works even if DOM structure changes
- ✅ Works even if classes change
- ✅ Works even if elements are reordered
- ✅ Multiple fallback layers
- ✅ High confidence matching

---

## Edge Cases Handled

### 1. Dynamic Content

**Scenario**: Element loads asynchronously after page load

**Solution**:
- Fingerprint includes stable attributes that persist across page loads
- Content-based matching allows identification even if structure changes
- Fallback selector provides additional safety net

### 2. A/B Testing

**Scenario**: Page structure differs for different users

**Solution**:
- Primary identifiers (ID, data attributes) usually stable across variants
- Multiple matching criteria provide resilience
- Low confidence matches can trigger user confirmation

### 3. Multiple Matches

**Scenario**: Multiple elements match the fingerprint

**Solution**:
- Scoring system ranks matches by confidence
- Context (parent, sibling position) disambiguates
- Since ticket My-Prompt-Manager-je37 a fingerprint keeps no text, so two buttons that differ only by
  their text tie (35 each with the same `name` and `type`). Two that would tie with the place among
  siblings (`siblingIndexMatch`, 3 points) set aside tie as well: a page that swaps them would give
  the button to the other one (CodeRabbit on PR #639)
- On a tie, the selector stored with the pick decides among the elements that score highest
  (`toldBySelector`, My-Prompt-Manager-891m):
  - one scores highest, by its place alone: it is the match when the selector matches it (`#action`,
    which 2.0.1 stored for one of two buttons with that ID) or, on a Custom site only, when the selector
    finds nothing on the page because the page makes its IDs anew at each load:
    `#ember123 > button:nth-of-type(2)`, that ancestor `ember456` at the next visit
    (`standsUnderNewId`). The ID there must differ from the selector's by its digits alone, the rest of
    the path must be the one to the element, and its parent's tag and test ID, the number of its
    siblings and its depth must be those of the pick;
  - several do, and the pick was stored up to 2.0.1, which did not check that an ID or a path matched
    one element: the match is the first of them that the selector matches. 2.0.1 took the first of
    them, whether or not the selector matched it; the first the selector matches on the page can be
    another, which fits the pick less. When the selector does not match the one 2.0.1 took, the match is
    the first it does that the page shows (`getClientRects`: an element in a `display: none` has no box),
    and there is none when the page shows none of them. A page can keep a hidden twin with the same ID
    before the one it shows, a folded comment or the composer of its narrow layout: the button would go
    into it, and show nowhere, where 2.0.1 showed it. The text field the injector works on comes before
    another, as it does when the selector alone is used. `meta.url`, the page's address, marks such a
    pick, empty too, as 2.0.1's import of a configuration code stored it: no release since keeps it. Only
    whether it is there is read
- Otherwise `findElement` returns `null` and logs a warning: the caller uses the selector
  (`injector.ts`, `placement-repair.ts`), and when it finds nothing the button is placed as on a site
  with no pick
- A configuration code holds no `meta.url` (`sanitizeFingerprint` drops it), so a pick of 2.0.1 exported
  and imported since is taken for one made since. When several score highest, the caller then takes the
  first the selector matches: the button can go by another of two elements with one ID, where the pick
  itself, not exported, finds the one 2.0.1 found. Picking the element again settles it
- The rule for an ID made anew is not for a built-in Platform. No pick tells apart a page that made the ID
  of the toolbar anew and one that shows another such toolbar and not the one picked, no longer or not
  yet:
  - a Custom site's button is placed at the first look, and goes by the toolbar on both, as 2.0.1 did.
    `injector.ts` asks for the rule there: it gives `findElement` its text field (`customSiteField`). Once
    the page renders that toolbar again, without the text field, the button stands by it no more, as with
    any pick on a Custom site, in 2.0.1 too: a new text field has it placed again, and so does an in-page
    navigation, with the same text field too;
  - a Platform renders its toolbars after its editor, and again while the user works. There the button
    waits for the toolbar picked, on the text field or at a later anchor of the Platform, and goes to it
    when it renders. With the rule, held back until that wait was over, it went to the other toolbar 5 s
    after each time the page rendered that one, then back to its place at the next, without end.
    Without it, the button stays at its place on a Platform that makes its IDs anew at each load, when
    the element picked is told from its twins by its place alone: 2.0.1 found some of those (350 of its
    own picks in the measure below, 594 of those made since)
- What these rules hold to, measured on generated pages against 2.0.1 and against `findElement`
  without them, for picks of 2.0.1 and picks made since, on a Platform and on a Custom site:
  - the picked part is on the page at the first look (301,912 picks): no placement right in both is lost,
    and none right without the rules on a page unchanged since the pick. Of the placements right in 2.0.1,
    its own picks lose 1,839 on a Custom site (4,887 without the rules) and 2,189 on a Platform (4,902);
  - the page renders in parts, some up to 15 s late (108,666 picks): the same. The picks of 2.0.1 lose 362
    on a Custom site (1,139 without the rules) and 364 on a Platform (999);
  - a pick made since is placed on a Platform as without the rules, in every one of these trials;
  - the button is in a hidden element only where it is in 2.0.1 or without the rules too;
  - the rule for an ID made anew has a cost beside its gain. Of the picks made since, it finds 594 again on
    a Custom site, all right in 2.0.1, and places 20 by a wrong element, 10 of them right in 2.0.1. On pages
    whose buttons differ by their text alone and whose IDs are always new, 205 of 24,264 picks are right
    again, and 12 are at a wrong element where 2.0.1 was right. Without the rule the button is on the text
    field for all of these
- A pick made since does not take the first of several, and the caller takes the first the selector
  matches. Measured on 301,912 picks on generated pages, it would gain 103 placements and lose 26, 3 of
  them right in 2.0.1, which had the text too: the same toolbar shown once more, in a dialog say, fits
  the pick better than the picked one, whose state or neighbors have changed
- After a tie, the selector's element is taken even when it scores below the elements that tie: the
  picked one may have changed since (its label from Send to Stop, a button added to its toolbar) while
  its twins have not. Refusing it was measured on generated chat pages: of 66,266 picks looked for
  again on a page changed since, 1,834 that were right found no element any more, to spare 838 that
  were wrong

- **A label with an address, a class made of a token** (My-Prompt-Manager-j6ge). A new pick leaves them out,
  measured on the same generated pages with such values written in them, against the picks made without the rule.
  On a page unchanged since the pick, none of 60,774 is lost, on a Platform or on a Custom site: pages complete
  when the content script first looks, with no Prompts button in the toolbar at the pick. On a changed one:
  - of 32,434 picks whose label holds an address or a card number, 881 more are right on a Platform and 538 fewer
    (885 and 535 on a Custom site): on a page that names other people since, 467 and 17; on one that names the
    same people, 414 and 521. The loss is on pages where several elements are told apart by their address alone;
  - of 42,008 picks near a class made of a token, 2,659 more are right on a Platform and 461 fewer (2,665 and 446
    on a Custom site);
  - of 150,342 picks on the pages with no such value, none differs;
  - `type` and `role` are kept as written: of 32,984 picks near one that holds an address, leaving it out gave 116
    and lost 138 on a Platform, all on pages that name the same people; with the sensitive words, 248 and 270.

  **A limit**: an element told from its neighbors by such a label or class alone now goes by its path alone.
  - The pick is made on the finished page, so its path counts a notice the page adds above the composer a second
    later. At its first look, the content script does not find that path. On a Platform it looks again as the page
    renders; on a Custom site it does not, and the Prompts button stays on the text field. At worst, with such a
    value in every label or class, on the same page rendered in parts, a Custom site loses 16 picks of 2,265
    (labels) and 25 of 2,250 (classes), a Platform 4 of 1,829 and 19 of 1,676.
  - When the page also makes its ids anew at each load, a path that starts at one finds nothing: at worst again,
    a Platform loses 93 picks of 1,257 (labels) and 192 (classes), a Custom site 105 of 1,551 and 196.
- **The Prompts button in the toolbar** (My-Prompt-Manager-j6ge). At "Place again" it stands among the buttons, and
  the content script takes it out before it looks for the pick: a pick does not count it, in its path nor in its
  siblings ([ELEMENT_PICKER_IMPLEMENTATION.md](./ELEMENT_PICKER_IMPLEMENTATION.md)). Counted, as up to 2.0.1,
  3,795 of 36,362 picks on an unchanged page did not come back to their element, such as one of four like buttons,
  whose neighbor was taken; all do now. A pick stored so stays as it is until the user picks again.

### 4. No Matches

**Scenario**: Element no longer exists or changed significantly

**Solution**:
1. Try fingerprint matching (no match)
2. Try fallback selector (no match)
3. Log warning with details
4. Fall back to default positioning
5. Notify user in debug mode

**An element with too little to tell it**: a button with no `id`, test id, name nor label scores 20 of the 30
points it needs (its tag, its `type`, its place), since a pick keeps no text. Its selector alone places the
button (`main > div > button:nth-of-type(2)`): right as long as the page keeps the path to it, and wrong, or on
the text field, once the page changes that path. Up to 2.0.1 its text gave it 13 points more. The same goes for
an element whose only label holds an e-mail address or a card number.

### 5. Migration from Old System

**Scenario**: Existing users have old selector-based config

**Solution**:
- Keep `fallbackSelector` field for legacy support
- Migrate automatically on next element pick
- Both systems work in parallel during transition

---

## Performance Considerations

### Memory Usage

**Fingerprint Size**:
- Primary identifiers: ~200 bytes
- Secondary identifiers: ~100 bytes
- Content: ~150 bytes
- Context: ~100 bytes
- Attributes: ~200 bytes (variable)
- **Total: ~750 bytes per element** (vs ~50 bytes for selector)

**Trade-off**: 15x larger storage, but **100x more reliable**

### Matching Performance

**Algorithm Complexity**:
- Find candidates by tag: O(n) where n = elements with matching tag
- Score each candidate: O(1) per element
- Total: O(n) where n is typically < 100

**Performance Target**: < 5ms for matching (acceptable)

### Storage Impact

**Per Custom Site**:
- Old: 1 selector = ~50 bytes
- New: 1 fingerprint = ~750 bytes
- **Increase: 15x**

**Total Impact**:
- Assuming 10 custom sites = 7.5 KB (negligible)

---

## Success Metrics

### Reliability

**Target**: 95%+ match rate after DOM changes

**Measurement**:
```typescript
// Track match success
chrome.storage.local.set({
  'fingerprint-stats': {
    total Attempts: 1000,
    fingerprintMatches: 950,
    fallbackMatches: 40,
    failures: 10,
    successRate: 0.99
  }
});
```

### Performance

**Target**: < 5ms matching time

**Measurement**:
```typescript
const start = performance.now();
const element = generator.findElement(fingerprint);
const duration = performance.now() - start;
console.log(`Fingerprint matching took ${duration}ms`);
```

---

## Migration Strategy

### Phase 1: Parallel Systems (Week 1-2)

- ✅ Implement fingerprinting alongside existing selectors
- ✅ All new selections use fingerprints
- ✅ Old selections still use selectors (with deprecation warning)

### Phase 2: Gradual Migration (Week 3-4)

- ✅ Prompt users to re-pick elements
- ✅ Auto-migrate on next element selection
- ✅ Show migration progress in settings

### Phase 3: Selector Deprecation (Month 2)

- ✅ Remove selector-only code paths
- ✅ Keep fallback selector support
- ✅ Full fingerprint adoption

---

## Testing Plan

### Unit Tests

```typescript
describe('ElementFingerprintGenerator', () => {
  it('generates unique fingerprint for element with ID', () => {
    const element = document.createElement('button');
    element.id = 'submit-btn';
    element.setAttribute('data-testid', 'submit');
    element.textContent = 'Submit';
    
    const fingerprint = generator.generate(element);
    
    expect(fingerprint.primary.id).toBe('submit-btn');
    expect(fingerprint.primary.dataTestId).toBe('submit');
    expect(fingerprint.content).toEqual({}); // the text is never kept
  });
  
  it('finds element by fingerprint', () => {
    const element = document.getElementById('test-btn');
    const fingerprint = generator.generate(element);
    
    const found = generator.findElement(fingerprint);
    
    expect(found).toBe(element);
  });
  
  it('handles DOM structure changes', () => {
    // Create element
    const element = createTestElement();
    const fingerprint = generator.generate(element);
    
    // Change DOM structure (add parent div, reorder siblings)
    modifyDOMStructure();
    
    // Should still find element
    const found = generator.findElement(fingerprint);
    expect(found).toBe(element);
  });
});
```

### Integration Tests

1. **Real-world websites**: Test on Claude.ai, ChatGPT, etc.
2. **Dynamic content**: Test with SPAs
3. **A/B testing**: Test with variant layouts
4. **Performance**: Test with 1000+ elements on page

---

## Conclusion

**Benefits**:
- ✅ **95%+ reliability** vs current ~30%
- ✅ **Survives DOM changes** 
- ✅ **Multiple fallback layers**
- ✅ **Handles A/B testing**
- ✅ **Self-healing** through scoring system

**Trade-offs**:
- ⚠️ 15x larger storage (750 bytes vs 50 bytes) - acceptable
- ⚠️ More complex matching logic - manageable
- ⚠️ Migration needed for existing users - smooth transition

**Recommendation**: **Implement immediately** - this solves a critical UX problem.

---

**Next Steps**:
1. Implement `ElementFingerprintGenerator` class
2. Update `element-picker.ts` to use fingerprints
3. Update storage schema
4. Update `injector.ts` matching logic
5. Add migration path for existing configs
6. Test on real-world sites
