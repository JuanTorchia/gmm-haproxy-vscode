# Language Providers

Each provider is an isolated class that receives an AST and returns LSP-typed results. No provider imports from another provider.

---

## ValidationProvider

**File:** `server/src/validation/validator.ts`

Validates a `HaproxyDocument` against a specific HAProxy version and returns an array of LSP `Diagnostic` objects.

### Constructor

```typescript
new ValidationProvider(registry: VersionRegistry, version: string)
```

### Method: `validate(doc: HaproxyDocument): Diagnostic[]`

Returns at most `MAX_DIAGNOSTICS` (100) diagnostics to prevent flooding slow configs.

**Validation pipeline** (in order):

1. **Parse errors** — emitted first as `DiagnosticSeverity.Error`. These come from the parser itself (e.g. directive outside any section).

2. **Unknown directive** (`Error`) — the directive name is not in the registry for the current version. If the name exists in a higher version, the message suggests "available since X".

3. **Removed directive** (`Error`) — the directive existed in a previous version but has `removedInVersion` ≤ current version. The message includes a migration hint where available (e.g. `reqrep` → `http-request replace-value`).

4. **Deprecated directive** (`Warning`) — the directive has `deprecatedSinceVersion` ≤ current version. Still works in HAProxy but generates a warning in the editor.

5. **Wrong section** (`Error`) — the directive's `sections` array does not include the current section type. Example: `server` in a `frontend` section. A frontend directive in a `backend`, or the reverse, is a `Warning` when HAProxy ignores it and loads the config; `server/src/data/proxy-capability.ts` lists the ones it refuses.

6. **Mode mismatch** (`Error`) — directive has `httpOnly: true` but the section is in `mode tcp`, or `tcpOnly: true` but section is in `mode http`.

### Diagnostic Messages

All messages follow the pattern: *what is wrong* + *how to fix it*.

| Check | Severity | Example message |
|-------|----------|-----------------|
| Unknown directive | Error | `Unknown directive 'reqtimeout'. It may be available since HAProxy 2.4.` |
| Removed directive | Error | `'reqrep' was removed in HAProxy 2.1 and is not accepted by HAProxy 3.2. Use 'http-request replace-header', 'replace-path' or 'replace-uri' instead.` |
| Deprecated | Warning | `'redispatch' is deprecated since HAProxy 2.4. Use 'option redispatch' instead.` |
| Wrong section | Error | `'server' is not valid in a 'frontend' section. Valid sections: listen, backend.` |
| Directive of the other proxy type | Warning | `'use_backend' is ignored because a 'backend' section has no frontend capability. Remove it or move it to one of: frontend, listen.` |
| Name shared by two kinds of proxy | Warning in 3.1–3.2, Error from 3.3 | `backend 'app' has the same name as frontend 'app' on line 1. HAProxy 3.3 and later do not load the config. Rename one of them.` |
| Repeated server | Error | `Server 's' is already defined on line 2 of this section. HAProxy does not load the config. Give each server its own name.` |
| Undeclared ACL | Error | `ACL 'is_api' is not declared in this section, so HAProxy does not load the config. Add 'acl is_api <criterion>' above this line.` |
| HTTP-only in TCP | Error | `'option httplog' requires HTTP mode but this section is in TCP mode.` |
| TCP-only in HTTP | Error | `'tcp-request connection' requires TCP mode but this section is in HTTP mode.` |

---

## CompletionProvider

**File:** `server/src/completion/completionProvider.ts`

Provides context-aware completion items filtered by section type and current mode.

### Constructor

```typescript
new CompletionProvider(registry: VersionRegistry, version: string)
```

### Method: `provideCompletions(doc: HaproxyDocument, position: Position): CompletionItem[]`

**Algorithm:**

1. Find the section the cursor is on (`findSectionAtLine`). The active section is the last section whose `headerRange.startLine` is ≤ the cursor line.
2. If **no section** → return section keyword completions (`global`, `defaults`, `frontend`, `backend`, etc.).
3. If **inside a section** → return all directives valid for that section type, filtered by mode.

**Filtering:**
- Only directives whose `sections` includes the current `SectionType` are shown.
- If the section has a known mode, `httpOnly` directives are hidden in TCP mode and `tcpOnly` directives are hidden in HTTP mode.

**Sorting:** Non-deprecated first, then alphabetical within each group.

**Deprecated items** receive `tags: [CompletionItemTag.Deprecated]`, which causes VSCode to render them with a strikethrough.

### CompletionItem shape

```
label:         directive name (e.g. "option")
kind:          CompletionItemKind.Keyword
detail:        signature (e.g. "<name> [param ...]")
documentation: Markdown — description + since version + docs link
tags:          [Deprecated] if applicable
```

---

## HoverProvider

**File:** `server/src/hover/hoverProvider.ts`

Provides inline documentation when the user hovers over a directive keyword.

### Constructor

```typescript
new HoverProvider(registry: VersionRegistry, version: string)
```

### Method: `provideHover(doc: HaproxyDocument, position: Position): Hover | null`

Returns `null` if:
- The cursor is not over any directive (e.g. hovering on a blank line or section header).
- The directive is not in the registry (unknown directive).
- The cursor is over an argument, not the keyword itself.

**Hit detection:** Iterates all directives in all sections. For each directive:
1. Checks if the cursor line is within the directive's range.
2. Then checks if the cursor column is within the **keyword token** range specifically.

This ensures hover only triggers on the directive name, not its arguments.

### Hover content structure

```markdown
**`bind`** `<addr>[:<portrange>] [param*]`
---
Define a listener on the given address and port.

**Valid in:** frontend, listen
**Since:** HAProxy 2.4  |  ~~**Deprecated in:** 2.8~~
**Requires:** HTTP mode
**Current mode:** http

[📖 HAProxy Docs](https://docs.haproxy.org/3.1/configuration.html#4.2-bind)
```

| Section | Content |
|---------|---------|
| Title | `**\`name\`**` + signature in backticks |
| Separator | `---` horizontal rule |
| Description | One-line plain text |
| Sections | Comma-separated list of valid section types |
| Version | Since, deprecated (strikethrough), removed |
| Mode | Only shown if `httpOnly` or `tcpOnly` |
| Context | Current section mode (only if resolved) |
| Docs | Clickable link (only if `docsUrl` is set) |

---

## FormattingProvider

**File:** `server/src/formatting/formatter.ts`

Formats a HAProxy config document by normalizing indentation. Works on raw text — does not use the AST.

### Method: `format(doc: TextDocument, options: FormattingOptions): TextEdit[]`

Returns an empty array if the document is already correctly formatted (no-op case).

**Formatting rules:**

| Rule | Behavior |
|------|----------|
| Section headers | Always at column 0 (no leading whitespace) |
| Directives | Indented with one indent level (4 spaces by default, or `tabSize` from options) |
| Comments | Indented same as directives if inside a section; at column 0 if before any section |
| Blank lines | Maximum 1 consecutive blank line anywhere in the file |
| Trailing blanks | All trailing blank lines removed |
| Line endings | Normalized to `\n` (LF) |

**Options support:**
- `insertSpaces: true` → use `' '.repeat(tabSize)` as indent
- `insertSpaces: false` → use `\t` as indent
- `tabSize` → controls space count when `insertSpaces` is true

**Implementation note:** The formatter does a single linear pass over lines. It tracks:
- `inSection: boolean` — whether we've seen at least one section header
- `consecutiveBlanks: number` — to enforce the max-1 blank line rule

The entire document is replaced with a single `TextEdit.replace` covering the full range. If the result is identical to the input, an empty array is returned to avoid unnecessary `didChange` events.

---

## Symbol Resolution (shared)

**File:** `server/src/shared/symbolResolver.ts`

Definition, references, document highlight, and rename all need the names a config uses, so they share two helpers instead of importing from each other:

- `shared/symbolMentions.ts`: `collectMentions(doc)` lists every place that names a section, ACL or server, with the role that says how the name is looked up.
- `shared/symbolResolver.ts`: `SymbolTable` binds each mention to its definition over one or more documents; `findOccurrences(doc, position)` is the single-document shortcut.

Name matching is case-sensitive, as in HAProxy, and token-based, never substring text search.

| Symbol | Definition | References | Scope |
|--------|------------|------------|-------|
| Backend | `backend`, `listen` | `use_backend`, `default_backend`, `track <be>/<srv>`, `nbsrv(<be>)` and the other `be_*`/queue fetches, `srv_*(<be>/<srv>)`, `log backend@<be>`, `bind rhttp@<be>/<srv>`, `attach-srv`, `stats scope`, SPOE `use-backend` | Files |
| Stick table | proxy with a `stick-table` | `table <t>` of `track-sc*`, `stick` and `filter bwlim-*`, `write-to`, `sc_*`, `src_*`, `table_*`, `in_table` | Files |
| Frontend | `frontend`, `listen` | `fe_*(<fe>)`, `stats scope`, its stick table | Files |
| `defaults` | `defaults <name>` | `from <name>` in section headers | Files |
| ACL | `acl <name> …` | names in `if` / `unless` conditions, including `!<name>`, and `acl(<name>)` | Owning section |
| Server | `server <name>`, `server-template <prefix>` | `use-server`, `track`, `srv_*()`; `<prefix><n>` for a template | Owning section, or `<be>/<srv>` |
| Cache | `cache <name>` | `cache-use`, `cache-store`, `filter cache` | Files |
| Userlist | `userlist <name>` | `http_auth(<name>)`, `http_auth_group(<name>)` anywhere | Files |
| Resolvers | `resolvers <name>` | `resolvers <name>` on `server` and `default-server`, `do-resolve(<var>,<name>)`, `httpclient.resolvers.id` | Files |
| Peers | `peers <name>` | `stick-table … peers <name>`, `<name>/<table>` | Files |

Only rename loads other files; the other providers see the current document. A reference binds to a definition in its own file, else to the nearest one by directory, so `prod/` and `staging/` trees in one workspace stay apart. Several definitions at the same distance make the reference ambiguous.

Dynamic names such as `use_backend %[req.hdr(host)]` are not resolved. For negated ACL references the returned range excludes the `!`.

---

## DefinitionProvider

**File:** `server/src/definition/definitionProvider.ts`

### Method: `provideDefinition(doc: HaproxyDocument, position: Position): Location | null`

Returns the location of the definition occurrence for the symbol under the cursor (`F12`, `Ctrl+Click`). On the definition itself it returns its own location, which lets VS Code fall back to its references peek.

---

## ReferencesProvider

**File:** `server/src/references/referencesProvider.ts`

### Method: `provideReferences(doc: HaproxyDocument, position: Position, includeDeclaration: boolean): Location[]`

Backs **Find All References** (`Shift+F12`, `Shift+Alt+F12`). Returns every occurrence of the symbol under the cursor; the definition is dropped when `includeDeclaration` is `false`.

---

## DocumentHighlightProvider

**File:** `server/src/highlights/documentHighlightProvider.ts`

### Method: `provideHighlights(doc: HaproxyDocument, position: Position): DocumentHighlight[]`

Highlights all occurrences of the symbol under the cursor. The definition is returned with `DocumentHighlightKind.Write` and references with `DocumentHighlightKind.Read`, so themes can tell them apart.

---

## RenameProvider

**File:** `server/src/rename/renameProvider.ts`

### Method: `prepareRename(doc, position, related?): { range: Range; placeholder: string } | null`

Runs before the rename box opens (`F2`). Returns the range of the name under the cursor and the current name as placeholder, or `null` when the cursor is not on a name some config defines (a keyword, a predefined ACL such as `TRUE`), so VS Code shows "cannot rename" instead of opening the box.

### Method: `provideRename(doc, position, newName, related?): WorkspaceEdit | null`

Returns one `WorkspaceEdit` that replaces every mention of the symbol with `newName`, in the current document and in the related configs: the `*.cfg` files of the workspace folder (`WorkspaceIndex.documentsFor`) and the SPOE agent configs they load (`rename/relatedConfigs.ts`).

It throws a `RenameError`, shown to the user, rather than return an edit HAProxy would not load: the new name is invalid or already taken by a config linked to this one, a reference is ambiguous, or quotes split the name inside a word. When a config was too large to check, the server applies the edit and shows a warning.

`npm run test:haproxy` renames every definition of `test/fixtures/rename/` and checks each result with `haproxy -c` in Docker.

---

## SymbolsProvider

**File:** `server/src/symbols/symbolsProvider.ts`

### Method: `provideSymbols(doc: HaproxyDocument): DocumentSymbol[]`

Backs the Outline view, breadcrumbs, and **Go to Symbol in Editor** (`Ctrl+Shift+O`). Returns one symbol per section, labelled `<type> <name>` (or just `<type>` for unnamed sections such as `global`), with the section's full line range.

| Section type | `SymbolKind` |
|--------------|--------------|
| `global` | `Namespace` |
| `frontend` | `Interface` |
| `backend` | `Class` |
| `listen` | `Function` |
| `userlist` | `Object` |
| Other sections (`defaults`, `peers`, `resolvers`, `cache`, …) | `Module` |

Child symbols surface the structural directives of each section:

| Directive | Child label | `SymbolKind` | Detail |
|-----------|-------------|--------------|--------|
| `bind` | `bind <address>` | `Event` | — |
| `server`, `default-server` | `server <name>` | `Field` | server address |
| `acl` | `acl <name>` | `Constant` | — |
