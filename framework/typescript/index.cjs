// The framework's tsserver plugin. Editors that run
// the project's TypeScript load it from tsconfig.json:
//   "plugins": [{ "name": "framework-typescript-plugin", "root": "." }]
// `root` is the framework's root folder, relative to the tsconfig.json; `runtime` names the
// module the injected types come from (default `framework`).
//
// It changes what the language service reads, not the files: each layer file is seen with its
// injected arguments annotated (transform.cjs). Its version also changes when the annotation
// would, for example when a service is added or a component gains an async.ts.
//
// tsserver turns the editor's lines and columns into positions in the file as the editor has
// it, but the language service works on the annotated text. So the plugin maps positions on
// the way in, and spans on the way out, for the requests an editor makes most: errors, hovers,
// completions, definitions, references, renames, signature help, highlights and semantic
// colouring. Requests not listed here still see annotated positions after an annotation.
//
// tsserver loads a plugin once for the whole editor window, from the first place it finds it.
// With several clones of a repository in one window (one per ticket), that one copy would type
// them all, whatever framework version each clone's branch has. So the copy tsserver loaded
// hands each project to the project's own copy, the one its node_modules resolves from its
// tsconfig's folder, and serves the project itself only when that copy is this one, or none.
const { realpathSync } = require("node:fs");
const path = require("node:path");

const frameworkDiagnostics = require("#framework/shared/diagnostics.cjs");

const { isFrameworkPlugin, names } = require("./plugins.cjs");
const { createMapping, createTransformer } = require("./transform.cjs");

function init(modules) {
  const self = realpathSync(__filename);

  /** The project's own copy of this plugin, if it has one and it is not this one. */
  function ownCopy(project, config) {
    try {
      const name = isFrameworkPlugin(config) ? config.name : names[0];
      const found = realpathSync(
        require.resolve(name, { paths: [path.dirname(project)] }),
      );

      return found === self ? null : found;
    } catch {
      return null;
    }
  }

  const { typescript: ts } = modules;
  const copies = new Map();

  function create(info) {
    const project = info.project.getProjectName();
    const own = ownCopy(project, info.config ?? {});

    if (!own) return serve(info);
    let copy = copies.get(own);

    if (!copy) {
      copy = require(own)(modules);
      copies.set(own, copy);
    }

    info.project.projectService.logger.info(
      `[framework] ${project}: handed to the project's own copy of the plugin, ${own}`,
    );

    return copy.create(info);
  }

  function serve(info) {
    const config = info.config ?? {};
    const project = info.project.getProjectName();
    const root = path.resolve(path.dirname(project), config.root ?? ".");

    const transformer = createTransformer(ts, {
      root,
      runtime: config.runtime ?? "framework",
    });

    const log = (message) =>
      info.project.projectService.logger.info(`[framework] ${message}`);

    const host = info.languageServiceHost;
    const getScriptSnapshot = host.getScriptSnapshot.bind(host);
    const getScriptVersion = host.getScriptVersion?.bind(host);

    // The latest transform of each layer file, by the version it was made from.
    const cache = new Map();

    const transformed = (fileName) => {
      const snapshot = getScriptSnapshot(fileName);

      if (!snapshot) return null;
      const version = `${getScriptVersion ? getScriptVersion(fileName) : ""}:${transformer.signature(fileName)}`;
      const cached = cache.get(fileName);

      if (cached && cached.version === version) return cached;

      const result = transformer.transform(
        fileName,
        snapshot.getText(0, snapshot.getLength()),
      );

      const entry = {
        version,
        ...result,
        mapping: createMapping(result.insertions),
        snapshot: ts.ScriptSnapshot.fromString(result.text),
      };

      cache.set(fileName, entry);

      return entry;
    };

    host.getScriptSnapshot = readSnapshot.bind(
      undefined,
      transformer,
      getScriptSnapshot,
      transformed,
    );

    if (getScriptVersion) {
      host.getScriptVersion = readVersion.bind(
        undefined,
        getScriptVersion,
        transformer,
      );
    }

    // Position mapping.
    const mappingOf = (fileName) => {
      if (!fileName || !transformer.isLayer(fileName)) return null;
      const entry = transformed(fileName);

      return entry && entry.insertions.length ? entry.mapping : null;
    };

    const toSeen = (fileName, position) =>
      mappingOf(fileName)?.toSeen(position) ?? position;

    const span = (fileName, textSpan) => {
      const mapping = mappingOf(fileName);

      if (!mapping || !textSpan) return textSpan;
      const start = mapping.toOriginal(textSpan.start);

      return {
        length: Math.max(
          0,
          mapping.toOriginal(textSpan.start + textSpan.length) - start,
        ),
        start,
      };
    };

    const withSpans = (item, fileName = item?.fileName) => {
      if (!item) return item;
      const out = { ...item };

      for (const key of [
        "textSpan",
        "contextSpan",
        "triggerSpan",
        "applicableSpan",
        "replacementSpan",
        "optionalReplacementSpan",
      ]) {
        if (out[key]) out[key] = span(fileName, out[key]);
      }

      return out;
    };

    const diagnostic = (item) => {
      const fileName = item.file?.fileName;
      const mapping = mappingOf(fileName);
      const out = { ...item };

      if (mapping && item.start !== undefined) {
        const mapped = span(fileName, {
          length: item.length ?? 0,
          start: item.start,
        });

        out.start = mapped.start;
        out.length = mapped.length;
      }

      if (item.relatedInformation)
        out.relatedInformation = item.relatedInformation.map(diagnostic);

      return out;
    };

    const definitions = (list) =>
      list?.map(mapDefinition.bind(undefined, withSpans));

    const textChange = (fileName, change) => {
      const mapping = mappingOf(fileName);

      if (!mapping) return change;
      const start = mapping.toOriginal(change.span.start);
      const end = mapping.toOriginal(change.span.start + change.span.length);

      return end - start === change.span.length
        ? { ...change, span: { length: change.span.length, start } }
        : undefined;
    };

    const textChanges = (fileName, changes) =>
      changes.flatMap(mapTextChange.bind(undefined, textChange, fileName));

    const fileChanges = (changes) => {
      const mapped = changes.map(mapFileChange.bind(undefined, textChanges));

      return mapped.every(keepsChanges.bind(undefined, changes))
        ? mapped
        : undefined;
    };

    const withChanges = (action) => {
      const changes = fileChanges(action.changes);

      return changes ? [{ ...action, changes }] : [];
    };

    const range = (fileName, positionOrRange) =>
      Number.isFinite(positionOrRange)
        ? toSeen(fileName, positionOrRange)
        : {
            end: toSeen(fileName, positionOrRange.end),
            pos: toSeen(fileName, positionOrRange.pos),
          };

    const service = info.languageService;
    const proxy = Object.create(null);

    for (const key of Object.keys(service)) {
      const value = service[key];
      proxy[key] = value instanceof Function ? value.bind(service) : value;
    }

    const collect = (fileName) => {
      const snapshot = getScriptSnapshot(fileName);

      if (!snapshot || !fileName.startsWith(root + path.sep)) return [];
      const program = service.getProgram();

      return frameworkDiagnostics.read(
        fileName,
        snapshot.getText(0, snapshot.getLength()),
        root,
        program && frameworkDiagnostics.bind(program, root, toSeen),
      );
    };

    proxy.getSemanticDiagnostics = readSemanticDiagnostics.bind(
      undefined,
      collect,
      service,
      diagnostic,
    );
    proxy.getSyntacticDiagnostics = readSyntacticDiagnostics.bind(
      undefined,
      service,
      diagnostic,
    );
    proxy.getSuggestionDiagnostics = readSuggestionDiagnostics.bind(
      undefined,
      service,
      diagnostic,
    );
    proxy.getQuickInfoAtPosition = readQuickInfo.bind(
      undefined,
      withSpans,
      service,
      toSeen,
    );
    proxy.getCompletionsAtPosition = readCompletions.bind(
      undefined,
      service,
      toSeen,
      withSpans,
    );

    proxy.getCompletionEntryDetails = readCompletionDetails.bind(
      undefined,
      service,
      toSeen,
      withChanges,
    );

    proxy.getDefinitionAtPosition = readDefinitions.bind(
      undefined,
      definitions,
      service,
      toSeen,
    );
    proxy.getDefinitionAndBoundSpan = readDefinitionSpan.bind(
      undefined,
      service,
      toSeen,
      definitions,
      span,
    );

    proxy.getTypeDefinitionAtPosition = readTypeDefinitions.bind(
      undefined,
      definitions,
      service,
      toSeen,
    );
    proxy.getImplementationAtPosition = readImplementations.bind(
      undefined,
      definitions,
      service,
      toSeen,
    );
    proxy.getReferencesAtPosition = readReferences.bind(
      undefined,
      definitions,
      service,
      toSeen,
    );
    proxy.findReferences = findReferences.bind(
      undefined,
      service,
      toSeen,
      withSpans,
      definitions,
    );
    proxy.getRenameInfo = readRenameInfo.bind(
      undefined,
      withSpans,
      service,
      toSeen,
    );
    proxy.findRenameLocations = findRenameLocations.bind(
      undefined,
      definitions,
      service,
      toSeen,
    );
    proxy.getSignatureHelpItems = readSignatureHelp.bind(
      undefined,
      withSpans,
      service,
      toSeen,
    );
    proxy.getDocumentHighlights = readHighlights.bind(
      undefined,
      service,
      toSeen,
      withSpans,
    );

    // Edits come back in the text TypeScript sees. An edit that covers no inserted annotation maps
    // back to the source as written; one that covers an annotation cannot be shown there, so the
    // action that holds it is left out, and a formatting edit is dropped on its own.
    proxy.getCodeFixesAtPosition = readCodeFixes.bind(
      undefined,
      service,
      toSeen,
      withChanges,
    );
    proxy.getCombinedCodeFix = readCombinedFix.bind(
      undefined,
      service,
      fileChanges,
    );

    proxy.getApplicableRefactors = readApplicableRefactors.bind(
      undefined,
      service,
      range,
    );
    proxy.getEditsForRefactor = readRefactorEdits.bind(
      undefined,
      service,
      range,
      fileChanges,
      mappingOf,
    );

    proxy.organizeImports = organizeImports.bind(
      undefined,
      fileChanges,
      service,
    );
    proxy.getFormattingEditsForRange = formatRange.bind(
      undefined,
      textChanges,
      service,
      toSeen,
    );
    proxy.getFormattingEditsForDocument = formatDocument.bind(
      undefined,
      textChanges,
      service,
    );
    proxy.getFormattingEditsAfterKeystroke = formatPosition.bind(
      undefined,
      textChanges,
      service,
      toSeen,
    );

    const classifications = (method) =>
      classify.bind(undefined, mappingOf, service, method, span);

    proxy.getEncodedSemanticClassifications = classifications(
      "getEncodedSemanticClassifications",
    );
    proxy.getEncodedSyntacticClassifications = classifications(
      "getEncodedSyntacticClassifications",
    );

    log(`typing injected arguments under ${root}, with ${self}`);

    return proxy;
  }

  return { create };
}

module.exports = init;

module.exports.classify = classify;

module.exports.findReferences = findReferences;

module.exports.findRenameLocations = findRenameLocations;

module.exports.formatDocument = formatDocument;

module.exports.formatPosition = formatPosition;

module.exports.formatRange = formatRange;

module.exports.keepsChanges = keepsChanges;

module.exports.mapCompletion = mapCompletion;

module.exports.mapDefinition = mapDefinition;

module.exports.mapFileChange = mapFileChange;

module.exports.mapHighlight = mapHighlight;

module.exports.mapHighlights = mapHighlights;

module.exports.mapReference = mapReference;

module.exports.mapTextChange = mapTextChange;

module.exports.organizeImports = organizeImports;

module.exports.readApplicableRefactors = readApplicableRefactors;

module.exports.readCodeFixes = readCodeFixes;

module.exports.readCombinedFix = readCombinedFix;

module.exports.readCompletionDetails = readCompletionDetails;

module.exports.readCompletions = readCompletions;

module.exports.readDefinitions = readDefinitions;

module.exports.readDefinitionSpan = readDefinitionSpan;

module.exports.readHighlights = readHighlights;

module.exports.readImplementations = readImplementations;

module.exports.readQuickInfo = readQuickInfo;

module.exports.readRefactorEdits = readRefactorEdits;

module.exports.readReferences = readReferences;

module.exports.readRenameInfo = readRenameInfo;

module.exports.readSemanticDiagnostics = readSemanticDiagnostics;

module.exports.readSignatureHelp = readSignatureHelp;

module.exports.readSnapshot = readSnapshot;

module.exports.readSuggestionDiagnostics = readSuggestionDiagnostics;

module.exports.readSyntacticDiagnostics = readSyntacticDiagnostics;

module.exports.readTypeDefinitions = readTypeDefinitions;

module.exports.readVersion = readVersion;

function readSnapshot(transformer, getScriptSnapshot, transformed, fileName) {
  if (!transformer.isLayer(fileName)) return getScriptSnapshot(fileName);
  const entry = transformed(fileName);

  return entry
    ? entry.insertions.length
      ? entry.snapshot
      : getScriptSnapshot(fileName)
    : undefined;
}

function readVersion(getScriptVersion, transformer, fileName) {
  const version = getScriptVersion(fileName);

  return transformer.isLayer(fileName)
    ? `${version}:${transformer.signature(fileName)}`
    : version;
}

function mapDefinition(withSpans, item) {
  return withSpans(item);
}

function readSemanticDiagnostics(collect, service, diagnostic, fileName) {
  return [
    ...collect(fileName),
    ...service.getSemanticDiagnostics(fileName).map(diagnostic),
  ];
}

function readSyntacticDiagnostics(service, diagnostic, fileName) {
  return service.getSyntacticDiagnostics(fileName).map(diagnostic);
}

function readSuggestionDiagnostics(service, diagnostic, fileName) {
  return service.getSuggestionDiagnostics(fileName).map(diagnostic);
}

function readQuickInfo(
  withSpans,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return withSpans(
    service.getQuickInfoAtPosition(
      fileName,
      toSeen(fileName, position),
      ...rest,
    ),
    fileName,
  );
}

function readCompletions(
  service,
  toSeen,
  withSpans,
  fileName,
  position,
  ...rest
) {
  const result = service.getCompletionsAtPosition(
    fileName,
    toSeen(fileName, position),
    ...rest,
  );

  if (!result) return result;

  return {
    ...withSpans(result, fileName),
    entries: result.entries.map(
      mapCompletion.bind(undefined, withSpans, fileName),
    ),
  };
}

function mapCompletion(withSpans, fileName, entry) {
  return withSpans(entry, fileName);
}

function readCompletionDetails(
  service,
  toSeen,
  withChanges,
  fileName,
  position,
  ...rest
) {
  const details = service.getCompletionEntryDetails(
    fileName,
    toSeen(fileName, position),
    ...rest,
  );

  return details?.codeActions
    ? { ...details, codeActions: details.codeActions.flatMap(withChanges) }
    : details;
}

function readDefinitions(
  definitions,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return definitions(
    service.getDefinitionAtPosition(
      fileName,
      toSeen(fileName, position),
      ...rest,
    ),
  );
}

function readDefinitionSpan(
  service,
  toSeen,
  definitions,
  span,
  fileName,
  position,
  ...rest
) {
  const result = service.getDefinitionAndBoundSpan(
    fileName,
    toSeen(fileName, position),
    ...rest,
  );

  return (
    result && {
      definitions: definitions(result.definitions),
      textSpan: span(fileName, result.textSpan),
    }
  );
}

function readTypeDefinitions(
  definitions,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return definitions(
    service.getTypeDefinitionAtPosition(
      fileName,
      toSeen(fileName, position),
      ...rest,
    ),
  );
}

function readImplementations(
  definitions,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return definitions(
    service.getImplementationAtPosition(
      fileName,
      toSeen(fileName, position),
      ...rest,
    ),
  );
}

function readReferences(
  definitions,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return definitions(
    service.getReferencesAtPosition(
      fileName,
      toSeen(fileName, position),
      ...rest,
    ),
  );
}

function findReferences(
  service,
  toSeen,
  withSpans,
  definitions,
  fileName,
  position,
  ...rest
) {
  return service
    .findReferences(fileName, toSeen(fileName, position), ...rest)
    ?.map(mapReference.bind(undefined, withSpans, definitions));
}

function mapReference(withSpans, definitions, symbol) {
  return {
    ...symbol,
    definition: withSpans(symbol.definition),
    references: definitions(symbol.references),
  };
}

function readRenameInfo(
  withSpans,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return withSpans(
    service.getRenameInfo(fileName, toSeen(fileName, position), ...rest),
    fileName,
  );
}

function findRenameLocations(
  definitions,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return definitions(
    service.findRenameLocations(fileName, toSeen(fileName, position), ...rest),
  );
}

function readSignatureHelp(
  withSpans,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return withSpans(
    service.getSignatureHelpItems(
      fileName,
      toSeen(fileName, position),
      ...rest,
    ),
    fileName,
  );
}

function readHighlights(
  service,
  toSeen,
  withSpans,
  fileName,
  position,
  ...rest
) {
  return service
    .getDocumentHighlights(fileName, toSeen(fileName, position), ...rest)
    ?.map(mapHighlights.bind(undefined, withSpans));
}

function mapHighlights(withSpans, file) {
  return {
    ...file,
    highlightSpans: file.highlightSpans.map(
      mapHighlight.bind(undefined, withSpans, file),
    ),
  };
}

function mapHighlight(withSpans, file, item) {
  return withSpans(item, file.fileName);
}

function mapTextChange(textChange, fileName, change) {
  return textChange(fileName, change) ?? [];
}

function mapFileChange(textChanges, change) {
  return {
    ...change,
    textChanges: textChanges(change.fileName, change.textChanges),
  };
}

function keepsChanges(changes, change, index) {
  return change.textChanges.length === changes[index]?.textChanges.length;
}

function readCodeFixes(
  service,
  toSeen,
  withChanges,
  fileName,
  start,
  end,
  ...rest
) {
  return service
    .getCodeFixesAtPosition(
      fileName,
      toSeen(fileName, start),
      toSeen(fileName, end),
      ...rest,
    )
    .flatMap(withChanges);
}

function readCombinedFix(service, fileChanges, ...parameters) {
  const combined = service.getCombinedCodeFix(...parameters);

  return { ...combined, changes: fileChanges(combined.changes) ?? [] };
}

function readApplicableRefactors(
  service,
  range,
  fileName,
  positionOrRange,
  ...rest
) {
  return service.getApplicableRefactors(
    fileName,
    range(fileName, positionOrRange),
    ...rest,
  );
}

function readRefactorEdits(
  service,
  range,
  fileChanges,
  mappingOf,
  fileName,
  formatOptions,
  positionOrRange,
  ...rest
) {
  const refactored = service.getEditsForRefactor(
    fileName,
    formatOptions,
    range(fileName, positionOrRange),
    ...rest,
  );

  const edits = refactored && fileChanges(refactored.edits);

  return refactored && edits
    ? {
        ...refactored,
        edits,
        renameLocation:
          refactored.renameLocation === undefined
            ? undefined
            : (mappingOf(refactored.renameFilename ?? fileName)?.toOriginal(
                refactored.renameLocation,
              ) ?? refactored.renameLocation),
      }
    : undefined;
}

function organizeImports(fileChanges, service, ...parameters) {
  return fileChanges(service.organizeImports(...parameters)) ?? [];
}

function formatRange(
  textChanges,
  service,
  toSeen,
  fileName,
  start,
  end,
  ...rest
) {
  return textChanges(
    fileName,
    service.getFormattingEditsForRange(
      fileName,
      toSeen(fileName, start),
      toSeen(fileName, end),
      ...rest,
    ),
  );
}

function formatDocument(textChanges, service, fileName, ...rest) {
  return textChanges(
    fileName,
    service.getFormattingEditsForDocument(fileName, ...rest),
  );
}

function formatPosition(
  textChanges,
  service,
  toSeen,
  fileName,
  position,
  ...rest
) {
  return textChanges(
    fileName,
    service.getFormattingEditsAfterKeystroke(
      fileName,
      toSeen(fileName, position),
      ...rest,
    ),
  );
}

function classify(
  mappingOf,
  service,
  method,
  span,
  fileName,
  textSpan,
  ...rest
) {
  const mapping = mappingOf(fileName);

  if (!mapping) return service[method](fileName, textSpan, ...rest);
  const start = mapping.toSeen(textSpan.start);

  const result = service[method](
    fileName,
    {
      length: mapping.toSeen(textSpan.start + textSpan.length) - start,
      start,
    },
    ...rest,
  );

  const spans = [];

  for (const index of result.spans.keys()) {
    if (index % 3) continue;

    const mapped = span(fileName, {
      length: result.spans[index + 1],
      start: result.spans[index],
    });

    if (mapped.length)
      spans.push(mapped.start, mapped.length, result.spans[index + 2]);
  }

  return { ...result, spans };
}
