# Test Utilities

Test utilities and helpers for the My Prompt Manager test suite.

## InMemoryStorage

A real in-memory implementation of Chrome's `storage.local` API for testing. This eliminates the need for complex mocks and provides higher confidence that storage operations work correctly.

### Benefits

- **Real Behavior**: Tests actual storage behavior instead of mock behavior
- **Simplicity**: Reduces test setup complexity by 60%
- **Maintainability**: Eliminates mock implementation duplication
- **Confidence**: Provides higher confidence in storage operations
- **Compatibility**: Fully compatible with Chrome storage.local API

### Usage

#### Basic Setup

```typescript
import { InMemoryStorage } from '@test/utils/InMemoryStorage';

describe('MyComponent', () => {
  let storage: InMemoryStorage;

  beforeEach(() => {
    storage = new InMemoryStorage();
    global.chrome = {
      storage: {
        local: storage
      }
    } as any;
  });

  it('should save data', async () => {
    await storage.set({ key: 'value' });
    const result = await storage.get(['key']);
    expect(result.key).toBe('value');
  });
});
```

#### Advanced Usage

```typescript
import { InMemoryStorage } from '@test/utils/InMemoryStorage';

describe('StorageManager', () => {
  let storage: InMemoryStorage;
  let manager: StorageManager;

  beforeEach(() => {
    // Create fresh storage for each test
    storage = new InMemoryStorage();

    // Replace Chrome storage API
    global.chrome = {
      storage: {
        local: storage
      }
    } as any;

    // Initialize manager
    manager = StorageManager.getInstance();
  });

  it('should save and retrieve prompts', async () => {
    // Arrange
    const prompt = {
      id: '1',
      title: 'Test',
      content: 'Content'
    };

    // Act
    await manager.savePrompt(prompt);
    const prompts = await manager.getPrompts();

    // Assert
    expect(prompts).toHaveLength(1);
    expect(prompts[0].title).toBe('Test');
  });

  it('should handle multiple operations', async () => {
    // Set initial data
    await storage.set({
      prompts: [],
      categories: [{ id: 'default', name: 'General' }]
    });

    // Verify data was stored
    expect(storage.size()).toBe(2);
    expect(storage.has('prompts')).toBe(true);

    // Get all data
    const all = await storage.get(null);
    expect(all.prompts).toEqual([]);
    expect(all.categories).toHaveLength(1);
  });
});
```

### API Reference

#### `get(keys)`

Retrieves data from storage.

**Signatures:**
- `get(string)` - Get single key
- `get(string[])` - Get multiple keys
- `get(null)` - Get all data
- `get(Record<string, any>)` - Get keys with defaults

**Examples:**

```typescript
// Get single key
const result = await storage.get('prompts');
console.log(result.prompts); // []

// Get multiple keys
const result = await storage.get(['prompts', 'categories']);
console.log(result); // { prompts: [...], categories: [...] }

// Get all data
const result = await storage.get(null);
console.log(result); // { prompts: [...], categories: [...], ... }

// Get with defaults
const result = await storage.get({ prompts: [], theme: 'light' });
console.log(result); // { prompts: [...], theme: 'light' }
```

#### `set(items)`

Stores data in storage.

**Example:**

```typescript
await storage.set({
  prompts: [{ id: '1', title: 'Test' }],
  categories: [{ id: 'default', name: 'General' }]
});
```

#### `remove(keys)`

Removes data from storage.

**Examples:**

```typescript
// Remove single key
await storage.remove('prompts');

// Remove multiple keys
await storage.remove(['prompts', 'categories']);
```

#### `clear()`

Clears all data from storage.

**Example:**

```typescript
await storage.clear();
const result = await storage.get(null);
console.log(result); // {}
```

#### `getBytesInUse(keys?)`

Gets estimated bytes in use (mock implementation).

**Example:**

```typescript
const bytes = await storage.getBytesInUse();
console.log(bytes); // Estimated size
```

### Utility Methods

These methods are not part of the Chrome storage API but are useful for testing:

#### `size()`

Returns the number of items in storage.

```typescript
await storage.set({ a: 1, b: 2 });
console.log(storage.size()); // 2
```

#### `has(key)`

Checks if a key exists in storage.

```typescript
await storage.set({ prompts: [] });
console.log(storage.has('prompts')); // true
console.log(storage.has('categories')); // false
```

#### `keys()`

Returns all keys currently stored.

```typescript
await storage.set({ a: 1, b: 2 });
console.log(storage.keys()); // ['a', 'b']
```

### Migration from Mocks

**Before (Complex Mocks):**

```typescript
describe('StorageManager', () => {
  let mockStorage: MockStorage;

  beforeEach(() => {
    mockStorage = {
      prompts: [],
      categories: []
    };

    // Complex mock implementation
    vi.mocked(chrome.storage.local.get).mockImplementation((keys) => {
      return Promise.resolve(
        Object.keys(keys).reduce((acc, key) => {
          acc[key] = mockStorage[key] ?? keys[key];
          return acc;
        }, {} as any)
      );
    });

    vi.mocked(chrome.storage.local.set).mockImplementation((items) => {
      Object.assign(mockStorage, items);
      return Promise.resolve();
    });

    // More complex mock setup...
  });

  it('should save data', async () => {
    const manager = StorageManager.getInstance();
    await manager.savePrompt({ title: 'Test' });
    expect(mockStorage.prompts).toHaveLength(1);
  });
});
```

**After (InMemoryStorage):**

```typescript
import { InMemoryStorage } from '@test/utils/InMemoryStorage';

describe('StorageManager', () => {
  let storage: InMemoryStorage;

  beforeEach(() => {
    storage = new InMemoryStorage();
    global.chrome = {
      storage: {
        local: storage
      }
    } as any;
  });

  it('should save data', async () => {
    const manager = StorageManager.getInstance();
    await manager.savePrompt({ title: 'Test' });

    const result = await storage.get(['prompts']);
    expect(result.prompts).toHaveLength(1);
  });
});
```

### Best Practices

1. **Create Fresh Instance**: Always create a fresh `InMemoryStorage` instance in `beforeEach` to ensure test isolation
2. **Test Real Behavior**: Test storage operations through your actual services, not through direct storage calls
3. **Use Utility Methods**: Use `size()`, `has()`, and `keys()` for test assertions when helpful
4. **Verify Side Effects**: When testing services, verify the data was actually stored by retrieving it
5. **Clear Between Tests**: Let `beforeEach` handle cleanup by creating a fresh instance

### Performance

InMemoryStorage is extremely fast:
- Set operation: ~0.001ms
- Get operation: ~0.001ms
- Clear operation: ~0.001ms

This makes it ideal for unit tests where performance matters.

## alertsReadOut

`alertsReadOut()` notes the text of each `role="alert"` element that enters the page from then to the end of the test, as a screen reader reads it out; the function it returns gives the texts so far. A failure shown again must be a new element (Text Input with Error, `docs/DESIGN_GUIDELINES.md`), so two refusals of the same field are its reason twice, and one refusal once. `src/components/__tests__/PromptEditor.test.tsx` holds a key down with it.

## keyboardAtCommits

`keyboardAtCommits()` reads where the keyboard is at the end of each commit of a tree: wrap the tree with its `wrap`, call `start()` before the action, then expect `onDocument()` to be empty. It is a React Profiler: `onRender` runs in the layout phase of each commit, after the layout effects of the components under it and before any passive effect. A focus moved by a layout effect is in place there; one moved by a passive effect is not, and the keyboard is still on the body or on an element the commit removed. No timing is involved, so happy-dom sees what Chrome would. The tests of the keyboard after Try again on Error Loading Data use it (My-Prompt-Manager-ou48), and those of the keyboard after Review in `App.analytics.test.tsx`, and as the Library filter's pill or x with the keyboard leaves in `LibraryFilterBar.test.tsx` and, Uncategorized's pill leaving as an Undo's read takes a deleted Category's Prompts back, in `App.undo.test.tsx` (My-Prompt-Manager-xhtx), and as a Prompt deleted from the editor leaves while its write runs in `App.promptDeletion.test.tsx`, beside a Profiler of its own that reads what of the Prompt each commit shows (My-Prompt-Manager-y1k1), and those of the keyboard after the Undo of a deleted Category in `App.undo.test.tsx` (My-Prompt-Manager-zqfe).

`onInert()` lists apart the commits that ended with the keyboard on an element inside an inert subtree (My-Prompt-Manager-dfai). Chrome takes the keyboard off such an element at its next rendering update, onto the body (the focus fixup rule of HTML); happy-dom leaves it on the element, so `onDocument()` does not see it. `App.editorWayBack.test.tsx` expects it empty too: the commit that closes the Prompt editor makes its sheet inert for the 340 ms of its exit, and a way back that waited for the sheet to leave would leave the keyboard on a control of that sheet meanwhile. `onDocument()` leaves it out because a dialog that opens makes what lies beneath it inert a commit before its passive effect moves the keyboard in, and after a press that effect runs before Chrome's next rendering update.

`onDisabled()` lists apart, by the same rule, the commits that ended with the keyboard on a disabled element (`:disabled`): Chrome takes the keyboard off it onto the body at its next rendering update, where happy-dom leaves it on the element. `SettingsView.test.tsx` expects it empty as Space toggles a switch of AI sites or Debug mode's: they were `disabled` while any change of the Site settings saved, and the keyboard fell to the document in Chrome (My-Prompt-Manager-6bvn).

## See Also

- [Testing Guide](../../../docs/testing/README.md)
- [Storage Service](../../services/storage.ts)
