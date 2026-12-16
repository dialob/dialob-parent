import { produce } from 'immer';
import camelCase from 'lodash.camelcase';
import { ComposerAction } from './actions';
import {
  ComposerState, DialobItemTemplate, ComposerCallbacks, ValueSetEntry, ContextVariableType, ContextVariable, Variable,
  ValidationRule, LocalizedString, TranslationMetadata,
  DialobItem
} from '../types';
import { isContextVariable } from '../utils/ItemUtils';
import { shiftValueSetTranslationIndices, syncValueSetTranslationIndices } from '../utils/ValueSetUtils';
import { reorderVariableSubset } from '../utils/VariableUtils';
import { cleanLocalizedString, cleanString } from '../utils/StringUtils';
import { SavingState } from '../dialogs/contexts/saving/SavingContext';
import { FlattenedItem } from '../components/tree/types';
import { TranslationResult } from '../backend/types';

export const generateItemIdWithPrefix = (state: ComposerState, prefix: string): string => {
  const idList = Object.keys(state.data).concat(state.variables?.map(v => v.name) || []);
  const matcher = `^(${prefix})(\\d*)$`;
  const existing = idList.filter(id => {
    const r = RegExp(matcher);
    return r.test(id);
  });
  let idx = 1;
  while (existing.findIndex(v => v === `${prefix}${idx}`) > -1) {
    idx++;
  }
  return `${prefix}${idx}`;
}

export const generateItemId = (state: ComposerState, itemTemplate: DialobItemTemplate): string => {
  const prefix = itemTemplate.view ? camelCase(itemTemplate.view) : itemTemplate.type;
  return generateItemIdWithPrefix(state, prefix);
};

export const generateValueSetId = (state: ComposerState, prefix = 'vs'): string => {
  let idx = 1;
  while (state.valueSets && state.valueSets.findIndex(vs => vs.id === `${prefix}${idx}`) > -1) {
    idx++;
  }
  return `${prefix}${idx}`;
}

const addItem = (state: ComposerState, itemTemplate: DialobItemTemplate, parentItemId: string, afterItemId?: string, callbacks?: ComposerCallbacks): void => {
  if (state.data[parentItemId] === undefined) {
    return;
  }

  const id = generateItemId(state, itemTemplate);
  const newItem = {
    ...itemTemplate,
    id: generateItemId(state, itemTemplate),
  }
  state.data[id] = Object.assign(newItem, { id });

  const newIndex = state.data[parentItemId].items?.findIndex(i => i === afterItemId);
  if (newIndex === undefined) {
    state.data[parentItemId].items = [id];
  } else if (newIndex < 0) {
    state.data[parentItemId].items?.push(id);
  } else {
    state.data[parentItemId].items?.splice(newIndex + 1, 0, id);
  }

  const onAddItem = callbacks?.onAddItem;
  if (onAddItem) {
    onAddItem(state, state.data[id]);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const updateItem = (state: ComposerState, itemId: string, attribute: string, value: any, language?: string): void => {
  if (state.data[itemId] === undefined || attribute === 'id' || attribute === 'type') {
    return;
  }

  if (language) {
    const cleanedValue = cleanString(value);
    if (state.data[itemId][attribute] === undefined) {
      state.data[itemId][attribute] = { [language]: cleanedValue };
    } else {
      state.data[itemId][attribute][language] = cleanedValue;
    }
  } else {
    if (value === undefined) {
      delete state.data[itemId][attribute];
    } else {
      state.data[itemId][attribute] = value;
    }
  }
}

const updateLocalizedString = (state: ComposerState, itemId: string, attribute: string, value: LocalizedString, index?: number): void => {
  const item = state.data[itemId];
  const cleanedValue = cleanLocalizedString(value);
  if (item && (attribute === 'label' || attribute === 'description')) {
    item[attribute] = cleanedValue;
  } else if (attribute === 'validations' && index !== undefined) {
    const validations = state.data[itemId].validations;
    if (validations) {
      const rule = validations[index];
      if (!rule) {
        return;
      }
      rule.message = cleanedValue;
    }
  } else {
    return;
  }
}

const convertItem = (state: ComposerState, itemId: string, itemTemplate: DialobItemTemplate): void => {
  const item = state.data[itemId];
  item.type = itemTemplate.type;
  item.view = itemTemplate.view;
  if (item.props) {
    Object.assign(item.props, itemTemplate.props);
  } else {
    item.props = itemTemplate.props;
  }
  if (itemTemplate.className) {
    if (Array.isArray(item.className)) {
      item.className = item.className.concat(itemTemplate.className.filter(className => item.className && item.className.indexOf(className) < 0));
    } else {
      item.className = itemTemplate.className;
    }
  }
}

const deleteItem = (state: ComposerState, itemId: string): void => {
  if (state.data[itemId] === undefined) {
    return;
  }

  // Collect item and children to delete
  const collect = (target: string): string[] => {
    const subItems = state.data[target].items;
    if (subItems) {
      return [target].concat(subItems.reduce((l, i) => l.concat(collect(i)), [] as string[]));
    } else {
      return [target];
    }
  }
  const toDelete = collect(itemId);

  // Collect non-global valuesets for to-be deleted items
  const globalValueSets = state.metadata?.composer?.globalValueSets || [];
  const valueSets = toDelete.map(iid => state.data[iid].valueSetId)
    .filter(vsId => vsId)
    .filter(vsId => globalValueSets.findIndex(gvs => gvs.valueSetId === vsId) === -1)

  // Delete items
  toDelete.forEach(itemId => {
    delete state.data[itemId];
  });

  // Delete valuesets
  valueSets.forEach(vsId => {
    const vsIdx = state.valueSets ? state.valueSets.findIndex(vs => vs.id === vsId) : -1;
    if (vsIdx > -1 && state.valueSets) {
      state.valueSets.splice(vsIdx, 1);
    }
  });

  // Clean up AI translation metadata for deleted items
  if (state.metadata.composer?.aiTranslations) {
    toDelete.forEach(deletedItemId => {
      state.metadata.composer!.aiTranslations = state.metadata.composer!.aiTranslations?.filter(
        t => !t.entryId.startsWith(`i:${deletedItemId}:`)
      );
    });
  }

  // Clean up AI translation metadata for deleted valuesets
  if (state.metadata.composer?.aiTranslations && valueSets.length > 0) {
    valueSets.forEach(vsId => {
      state.metadata.composer!.aiTranslations = state.metadata.composer!.aiTranslations?.filter(
        t => !t.entryId.startsWith(`v:${vsId}:`)
      );
    });
  }

  // Delete parent ref
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for (const [parentItemId, item] of Object.entries(state.data)) {
    const itemIndex = item.items ? item.items.findIndex(i => i === itemId) : -1;
    if (itemIndex > -1 && item.items) {
      item.items.splice(itemIndex, 1);
      break;
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const setItemProp = (state: ComposerState, itemId: string, key: string, value: any): void => {
  if (state.data[itemId] === undefined) {
    return;
  }

  if (state.data[itemId].props === undefined) {
    state.data[itemId].props = { [key]: value };
  } else {
    const props = state.data[itemId].props;
    if (props !== undefined) {
      props[key] = value;
    }
  }
}

const deleteItemProp = (state: ComposerState, itemId: string, key: string): void => {
  if (state.data[itemId] === undefined) {
    return;
  }

  const props = state.data[itemId]?.props;
  if (props !== undefined) {
    delete props[key];

    if (Object.keys(props).length === 0) {
      delete state.data[itemId].props;
    }
  }
}

const createValidation = (state: ComposerState, itemId: string, rule?: ValidationRule): void => {
  if (state.data[itemId] === undefined) {
    return;
  }

  const cleanedRule: ValidationRule = {
    message: rule?.message ? cleanLocalizedString(rule.message) : {},
    rule: rule?.rule ? rule.rule : ''
  }

  if (state.data[itemId].validations === undefined) {
    state.data[itemId].validations = [cleanedRule];
  } else {
    state.data[itemId].validations?.push(cleanedRule);
  }
}

const setValidationMessage = (state: ComposerState, itemId: string, index: number, language: string, message: string): void => {
  const validations = state.data[itemId].validations;
  if (validations) {
    const rule = validations[index];
    if (!rule) {
      return;
    }
    const cleanedMessage = cleanString(message);
    if (!rule.message) {
      rule.message = { [language]: cleanedMessage };
    } else {
      rule.message[language] = cleanedMessage;
    }
  }
}

const setValidationExpression = (state: ComposerState, itemId: string, index: number, expression: string | undefined): void => {
  const validations = state.data[itemId].validations;
  if (validations) {
    const rule = validations[index];
    if (!rule) {
      return;
    }
    rule.rule = expression;
  }
}

const deleteValidation = (state: ComposerState, itemId: string, index: number): void => {
  const validations = state.data[itemId].validations;
  if (validations) {
    const rule = validations[index];
    if (!rule) {
      return;
    }
    validations.splice(index, 1);

    // Clean up AI translation metadata for deleted validation
    if (state.metadata.composer?.aiTranslations) {
      const entryIdToDelete = `i:${itemId}:v:${index}`;
      state.metadata.composer.aiTranslations = state.metadata.composer.aiTranslations.filter(
        t => t.entryId !== entryIdToDelete
      );

      // Update indices for validations that come after the deleted one
      state.metadata.composer.aiTranslations.forEach(t => {
        if (t.entryId.startsWith(`i:${itemId}:v:`)) {
          const parts = t.entryId.split(':');
          const validationIndex = parseInt(parts[3], 10);
          if (validationIndex > index) {
            t.entryId = `i:${itemId}:v:${validationIndex - 1}`;
          }
        }
      });
    }
  }
}

const moveItem = (state: ComposerState, itemId: string, fromIndex: number, toIndex: number, fromParent: string, toParent: string): void => {
  if (state.data[itemId] === undefined) {
    return;
  }

  state.data[fromParent]?.items?.splice(fromIndex, 1);
  if (state.data[toParent].items === undefined) {
    state.data[toParent].items = [itemId];
  } else {
    state.data[toParent]?.items?.splice(toIndex, 0, itemId);
  }
}


const syncTree = (
  state: ComposerState,
  flattened: FlattenedItem[]
): void => {
  const parentMap: Record<string, string[]> = {};

  parentMap['questionnaire'] = [];

  for (const item of flattened) {
    const id = item.id as string;
    if (!parentMap[id]) {
      parentMap[id] = [];
    }
    const parentId = item.parentId ?? 'questionnaire';
    if (!parentMap[parentId]) {
      parentMap[parentId] = [];
    }
    parentMap[parentId].push(item.id as string);
  }

  for (const parentId in parentMap) {
    if (!state.data[parentId]) {
      continue;
    }
    state.data[parentId].items = parentMap[parentId];
  }
};

const createValueSet = (state: ComposerState, itemId: string | null, entries?: ValueSetEntry[]): void => {
  if (itemId && state.data[itemId] === undefined) {
    return;
  }

  const cleanedEntries: ValueSetEntry[] = entries ? entries.map(e => ({ ...e, label: cleanLocalizedString(e.label) })) : [];

  const valueSetId = generateValueSetId(state, 'vs');
  const valueSet = {
    id: valueSetId,
    entries: cleanedEntries
  };

  if (!state.valueSets) {
    state.valueSets = [valueSet];
  } else {
    state.valueSets.push(valueSet);
  }

  if (itemId) {
    // Local valueset
    state.data[itemId].valueSetId = valueSetId;
  } else {
    // Global valueset
    if (!state.metadata.composer) {
      state.metadata.composer = {};
    }
    if (!state.metadata.composer.globalValueSets) {
      state.metadata.composer.globalValueSets = [];
    }
    state.metadata.composer.globalValueSets.push({ valueSetId, label: '' })
  }
}

const setValueSetEntries = (state: ComposerState, valueSetId: string, entries: ValueSetEntry[]): void => {
  if (state.valueSets) {
    const vsIdx = state.valueSets.findIndex(vs => vs.id === valueSetId);
    if (vsIdx > -1) {
      const cleanedEntries: ValueSetEntry[] = entries ? entries.map(e => ({ ...e, label: cleanLocalizedString(e.label) })) : [];
      state.valueSets[vsIdx].entries = cleanedEntries;
    }
  }
}

const addValueSetEntry = (state: ComposerState, valueSetId: string, entry?: ValueSetEntry, insertAfterIndex?: number): void => {
  if (state.valueSets) {
    const vsIdx = state.valueSets.findIndex(vs => vs.id === valueSetId);
    if (vsIdx > -1) {
      const cleanedEntry: ValueSetEntry = entry ? { ...entry, label: cleanLocalizedString(entry.label) } : { id: '', label: {} };
      if (state.valueSets[vsIdx].entries !== undefined) {
        if (insertAfterIndex !== undefined && insertAfterIndex >= -1) {
          const insertIndex = insertAfterIndex + 1;
          shiftValueSetTranslationIndices(state.metadata.composer?.aiTranslations, valueSetId, insertIndex, 1);
          state.valueSets[vsIdx].entries!.splice(insertIndex, 0, cleanedEntry);
        } else {
          state.valueSets[vsIdx].entries!.push(cleanedEntry);
        }
      } else {
        state.valueSets[vsIdx].entries = [cleanedEntry];
      }
    }
  }
}

const updateValueSetEntry = (state: ComposerState, valueSetId: string, index: number, entry: ValueSetEntry): void => {
  if (state.valueSets) {
    const vsIdx = state.valueSets.findIndex(vs => vs.id === valueSetId);
    if (vsIdx > -1 && state.valueSets[vsIdx].entries !== undefined && state.valueSets[vsIdx].entries![index] !== undefined) {
      state.valueSets[vsIdx].entries![index] = entry;
    }
  }
}

const updateValueSetEntryLabel = (state: ComposerState, valueSetId: string, index: number, text: string | null | undefined, language: string): void => {
  if (state.valueSets) {
    const vsIdx = state.valueSets.findIndex(vs => vs.id === valueSetId);
    if (vsIdx > -1 && state.valueSets[vsIdx].entries !== undefined && state.valueSets[vsIdx].entries![index] !== undefined && state.valueSets[vsIdx].entries![index].label !== undefined) {
      if (text === null || text === undefined) {
        delete state.valueSets[vsIdx].entries![index].label[language];
      } else {
        const cleanedText = cleanString(text);
        state.valueSets[vsIdx].entries![index].label[language] = cleanedText;
      }
    }
  }
}

const deleteValueSetEntry = (state: ComposerState, valueSetId: string, index: number): void => {
  if (state.valueSets) {
    const vsIdx = state.valueSets.findIndex(vs => vs.id === valueSetId);
    if (vsIdx > -1 && state.valueSets[vsIdx].entries !== undefined) {
      const deletedEntry = state.valueSets[vsIdx].entries![index];
      state.valueSets[vsIdx].entries!.splice(index, 1);

      // Clean up AI translation metadata for deleted valueset entry
      if (state.metadata.composer?.aiTranslations && deletedEntry) {
        const entryIdToDelete = `v:${valueSetId}:${index}:${deletedEntry.id}`;
        state.metadata.composer.aiTranslations = state.metadata.composer.aiTranslations.filter(
          t => t.entryId !== entryIdToDelete
        );

        // Update indices for entries that come after the deleted one
        state.metadata.composer.aiTranslations.forEach(t => {
          if (t.entryId.startsWith(`v:${valueSetId}:`)) {
            const parts = t.entryId.split(':');
            const entryIndex = parseInt(parts[2], 10);
            if (entryIndex > index) {
              // Reconstruct entry ID with decremented index
              t.entryId = `v:${valueSetId}:${entryIndex - 1}:${parts[3]}`;
            }
          }
        });
      }
    }
  }
}

const moveValueSetEntry = (state: ComposerState, valueSetId: string, from: number, to: number): void => {
  if (state.valueSets) {
    const vsIdx = state.valueSets.findIndex(vs => vs.id === valueSetId);
    if (vsIdx > -1 && state.valueSets[vsIdx].entries !== undefined) {
      const entries = state.valueSets[vsIdx].entries!;
      const newIndex = to > entries.length ? entries.length - 1 : to;
      entries.splice(newIndex, 0, entries.splice(from, 1)[0]);
      syncValueSetTranslationIndices(state.metadata.composer?.aiTranslations, valueSetId, entries);
    }
  }
}

const setGlobalValueSetName = (state: ComposerState, valueSetId: string, name: string): void => {
  if (state.metadata?.composer?.globalValueSets) {
    const gvsIdx = state.metadata.composer.globalValueSets.findIndex(gvs => gvs.valueSetId === valueSetId);
    if (gvsIdx > -1) {
      state.metadata.composer.globalValueSets[gvsIdx].label = name;
    }
  }
}

const deleteGlobalValueSet = (state: ComposerState, valueSetId: string): void => {
  if (state.valueSets && state.valueSets?.find(vs => vs.id === valueSetId) !== undefined && state.metadata?.composer?.globalValueSets !== undefined) {
    state.valueSets = state.valueSets.filter(vs => vs.id !== valueSetId);
    state.metadata.composer.globalValueSets = state.metadata.composer.globalValueSets.filter(gvs => gvs.valueSetId !== valueSetId);

    // Clean up AI translation metadata for deleted valueset
    if (state.metadata.composer?.aiTranslations) {
      state.metadata.composer.aiTranslations = state.metadata.composer.aiTranslations.filter(
        t => !t.entryId.startsWith(`v:${valueSetId}:`)
      );
    }
  }
}

const deleteLocalValueSet = (state: ComposerState, valueSetId: string): void => {
  if (state.valueSets && state.valueSets?.find(vs => vs.id === valueSetId) !== undefined) {
    state.valueSets = state.valueSets.filter(vs => vs.id !== valueSetId);

    // Clean up AI translation metadata for deleted valueset
    if (state.metadata?.composer?.aiTranslations) {
      state.metadata.composer.aiTranslations = state.metadata.composer.aiTranslations.filter(
        t => !t.entryId.startsWith(`v:${valueSetId}:`)
      );
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const setMetadataValue = (state: ComposerState, attr: string, value: any): void => {
  if (attr === 'tenantId' || attr === 'created' || attr === 'creator') {
    return;
  }
  state.metadata[attr] = value;
}

const setContextValue = (state: ComposerState, name: string, value: string): void => {
  if (!state.metadata.composer) {
    state.metadata.composer = {};
  }
  if (!state.metadata.composer.contextValues) {
    state.metadata.composer.contextValues = {};
  }
  state.metadata.composer.contextValues[name] = value;
}

const createVariable = (state: ComposerState, context: boolean, insertAfterIndex?: number): void => {
  const variableId = generateItemIdWithPrefix(state, context ? 'context' : 'var');

  const variable: ContextVariable | Variable = context ? {
    name: variableId,
    context: true,
    contextType: 'text'
  } : {
    name: variableId,
    expression: ''
  };

  if (!Array.isArray(state.variables)) {
    state.variables = [variable];
  } else if (insertAfterIndex !== undefined && insertAfterIndex >= -1) {
    state.variables.splice(insertAfterIndex + 1, 0, variable);
  } else {
    state.variables.push(variable);
  }
}

const createScopedExpressionVariable = (state: ComposerState, rowgroupId: string, callbacks?: ComposerCallbacks): void => {
  // Check if the parent exists and is a rowgroup
  if (!state.data[rowgroupId] || state.data[rowgroupId].type !== 'rowgroup') {
    return;
  }

  // Create the variable
  const variableId = generateItemIdWithPrefix(state, 'var');
  const variable: Variable = {
    name: variableId,
    expression: ''
  };

  // Add to variables array
  if (!Array.isArray(state.variables)) {
    state.variables = [variable];
  } else {
    state.variables.push(variable);
  }

  // Add variable ID to rowgroup's items array
  if (!state.data[rowgroupId].items) {
    state.data[rowgroupId].items = [];
  }
  state.data[rowgroupId].items.push(variableId);

  // Execute callback if provided
  const onAddItem = callbacks?.onAddItem;
  if (onAddItem) {
    // Create a pseudo-item for the callback
    const pseudoItem = { id: variableId, type: 'variable' } as DialobItem;
    onAddItem(state, pseudoItem);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const updateContextVariable = (state: ComposerState, variableId: string, contextType?: ContextVariableType | string, defaultValue?: any): void => {
  if (state.variables) {
    const varIdx = state.variables.findIndex(v => isContextVariable(v) && v.name === variableId);
    if (varIdx > -1) {
      if (contextType !== undefined) {
        (state.variables[varIdx] as ContextVariable).contextType = contextType;
      }
      if (defaultValue !== undefined) {
        (state.variables[varIdx] as ContextVariable).defaultValue = defaultValue;
      }
    }
  }
}

const updateExpressionVariable = (state: ComposerState, variableId: string, expression: string | undefined): void => {
  if (state.variables) {
    const varIdx = state.variables.findIndex(v => !isContextVariable(v) && v.name === variableId);
    if (varIdx > -1) {
      (state.variables[varIdx] as Variable).expression = expression;
    }
  }
}

const deleteVariable = (state: ComposerState, variableId: string): void => {
  if (state.variables) {
    const varIdx = state.variables.findIndex(v => v.name === variableId);
    if (varIdx > -1) {
      state.variables.splice(varIdx, 1);
    }
  }

  // Also remove the variable from any rowgroup's items array
  Object.values(state.data).forEach(item => {
    if (item.type === 'rowgroup' && item.items) {
      const idx = item.items.indexOf(variableId);
      if (idx > -1) {
        item.items.splice(idx, 1);
      }
    }
  });
}

const updateVariablePublishing = (state: ComposerState, variableId: string, published: boolean): void => {
  if (state.variables) {
    const varIdx = state.variables.findIndex(v => v.name === variableId);
    if (varIdx > -1) {
      (state.variables[varIdx]).published = published;
    }
  }
}

const updateVariableDescription = (state: ComposerState, variableId: string, description: string | undefined): void => {
  if (state.variables) {
    const varIdx = state.variables.findIndex(v => v.name === variableId);
    if (varIdx > -1) {
      (state.variables[varIdx]).description = description;
    }
  }
}

const moveVariable = (state: ComposerState, name: string, toFilteredIndex: number, context: boolean): void => {
  if (state.variables) {
    reorderVariableSubset(state.variables, name, toFilteredIndex, context);
  }
}

const addLanguage = (state: ComposerState, language: string, copyFrom?: string): void => {
  if (state.metadata.languages && state.metadata.languages.indexOf(language) > -1) {
    // Already exists, NO-OP
    return;
  }

  // Copy language
  if (copyFrom && copyFrom !== language) {
    // Items
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    for (const [itemId, item] of Object.entries(state.data)) {
      // Item label
      if (item.label) {
        item.label[language] = item.label[copyFrom];
      }
      // Item description
      if (item.description) {
        item.description[language] = item.description[copyFrom];
      }
      // Item validation messages
      if (item.validations) {
        item.validations.forEach(validation => {
          if (validation.message) {
            validation.message[language] = validation.message[copyFrom];
          }
        })
      }
    }
    // Valueset entry labels
    if (state.valueSets) {
      state.valueSets.forEach(vs => {
        vs.entries?.forEach(vse => {
          if (vse.label) {
            vse.label[language] = vse.label[copyFrom];
          }
        })
      })
    }
  }

  // Metadata 
  if (state.metadata.languages) {
    state.metadata.languages.push(language);
  } else {
    state.metadata.languages = [language];
  }
}

const deleteLanguage = (state: ComposerState, language: string): void => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for (const [itemId, item] of Object.entries(state.data)) {
    if (item.label) {
      delete item.label[language];
    }
    if (item.description) {
      delete item.description[language];
    }
    if (item.validations) {
      item.validations.forEach(v => {
        if (v.message) {
          delete v.message[language];
        }
      })
    }
  }

  if (state.valueSets) {
    state.valueSets.forEach(vs => {
      vs.entries?.forEach(vse => {
        if (vse.label[language]) {
          delete vse.label[language];
        }
      });
    });
  }

  if (state.metadata.languages) {
    const langIdx = state.metadata.languages.indexOf(language);
    if (langIdx > -1) {
      state.metadata.languages.splice(langIdx, 1);
    }
  }
}

const setRevision = (state: ComposerState, revision: string): void => {
  state._rev = revision;
}

const setForm = (state: ComposerState, form: ComposerState, tagName?: string): void => {
  Object.assign(state, form);
  if (tagName && tagName !== 'LATEST') {
    state._tag = tagName;
  } else {
    state._tag = undefined;
  }
}

const applyItemChanges = (state: ComposerState, newState: SavingState): void => {
  // Apply changes from the SavingContext - used to apply changes made in the ItemOptionsDialog
  if (!newState.item) {
    return;
  }
  const itemId = newState.item.id;
  state.data[itemId] = newState.item;
  state.valueSets = newState.valueSets;
  state.metadata.composer = newState.composerMetadata;

  if (newState.items) {
    Object.keys(newState.items).forEach(patchItemId => {
      if (state.data[patchItemId]) {
        state.data[patchItemId] = newState.items![patchItemId];
      }
    });
  }

  if (newState.variables) {
    state.variables = newState.variables;
  }
}

const applyListChanges = (state: ComposerState, newState: SavingState): void => {
  // Apply changes from the SavingContext - used to apply changes made in the GlobalListsDialog
  state.valueSets = newState.valueSets;
  state.metadata.composer = newState.composerMetadata;

  if (newState.items) {
    Object.keys(newState.items).forEach(itemId => {
      if (state.data[itemId]) {
        state.data[itemId] = newState.items![itemId];
      }
    });
  }

  if (newState.variables) {
    state.variables = newState.variables;
  }
}

const applyVariableChanges = (state: ComposerState, newState: SavingState): void => {
  // Apply changes from the SavingContext - used to apply changes made in the VariablesDialog
  state.variables = newState.variables;

  // Also apply any modified items (e.g., rowgroup items arrays that were updated)
  if (newState.items) {
    Object.keys(newState.items).forEach(itemId => {
      if (state.data[itemId]) {
        state.data[itemId] = newState.items![itemId];
      }
    });
  }
}

const applyVariableList = (state: ComposerState, variables: (ContextVariable | Variable)[]): void => {
  state.variables = variables;
}

const applyFormChanges = (state: ComposerState, newState: SavingState): void => {
  // Apply changes from the SavingContext - used to apply changes made in the FormOptionsDialog
  if (!newState.formMetadata) {
    return;
  }
  state.metadata = newState.formMetadata;
}

const applyTranslations = (state: ComposerState, translations: TranslationResult[], sourceLanguage: string, targetLanguage: string): void => {
  // Apply translations to the form and add AI translation metadata
  if (!state.metadata.composer) {
    state.metadata.composer = {};
  }
  if (!state.metadata.composer.aiTranslations) {
    state.metadata.composer.aiTranslations = [];
  }

  const timestamp = new Date().toISOString();

  translations.forEach(translation => {
    const parts = translation.id.split(':');

    if (parts[0] === 'i') {
      // Item translation: i:itemId:type or i:itemId:v:index
      const itemId = parts[1];
      const item = state.data[itemId];
      if (!item) return;

      if (parts[2] === 'l') {
        // Label - preserve existing translations
        item.label = {
          ...(item.label || {}),
          [targetLanguage]: translation.translatedText
        };
      } else if (parts[2] === 'd') {
        // Description - preserve existing translations
        item.description = {
          ...(item.description || {}),
          [targetLanguage]: translation.translatedText
        };
      } else if (parts[2] === 'v') {
        // Validation message - preserve existing translations
        const validationIndex = parseInt(parts[3], 10);
        if (item.validations && item.validations[validationIndex]) {
          item.validations[validationIndex].message = {
            ...(item.validations[validationIndex].message || {}),
            [targetLanguage]: translation.translatedText
          };
        }
      }
    } else if (parts[0] === 'v') {
      // ValueSet translation: v:valueSetId:index:entryId - preserve existing translations
      const valueSetId = parts[1];
      const entryIndex = parseInt(parts[2], 10);
      const valueSet = state.valueSets?.find(vs => vs.id === valueSetId);
      if (valueSet?.entries?.[entryIndex]) {
        valueSet.entries[entryIndex].label = {
          ...(valueSet.entries[entryIndex].label || {}),
          [targetLanguage]: translation.translatedText
        };
      }
    }

    // Add metadata
    const metadata: TranslationMetadata = {
      entryId: translation.id,
      sourceLanguage,
      targetLanguage,
      timestamp
    };
    state.metadata.composer!.aiTranslations!.push(metadata);
  });
}

const removeAITranslation = (state: ComposerState, entryId: string, targetLanguage: string): void => {
  // Remove AI translation metadata when user manually edits a field
  if (!state.metadata.composer?.aiTranslations) {
    return;
  }

  state.metadata.composer.aiTranslations = state.metadata.composer.aiTranslations.filter(
    t => !(t.entryId === entryId && t.targetLanguage === targetLanguage)
  );
}

export const formReducer = (state: ComposerState, action: ComposerAction, callbacks?: ComposerCallbacks): ComposerState => {
  if (state._tag && action.type !== 'setForm') {
    // if a version tag is loaded, then it's in read-only mode
    return state;
  }

  const newState = produce(state, state => {
    if (action.type === 'addItem') {
      addItem(state, action.config, action.parentItemId, action.afterItemId, action.callbacks ?? callbacks);
    } else if (action.type === 'updateItem') {
      updateItem(state, action.itemId, action.attribute, action.value, action.language);
    } else if (action.type === 'updateLocalizedString') {
      updateLocalizedString(state, action.itemId, action.attribute, action.value, action.index);
    } else if (action.type === 'changeItemType') {
      convertItem(state, action.itemId, action.config);
    } else if (action.type === 'deleteItem') {
      deleteItem(state, action.itemId);
    } else if (action.type === 'setItemProp') {
      setItemProp(state, action.itemId, action.key, action.value);
    } else if (action.type === 'deleteItemProp') {
      deleteItemProp(state, action.itemId, action.key);
    } else if (action.type === 'createValidation') {
      createValidation(state, action.itemId, action.rule);
    } else if (action.type === 'setValidationMessage') {
      setValidationMessage(state, action.itemId, action.index, action.language, action.message);
    } else if (action.type === 'setValidationExpression') {
      setValidationExpression(state, action.itemId, action.index, action.expression);
    } else if (action.type === 'deleteValidation') {
      deleteValidation(state, action.itemId, action.index);
    } else if (action.type === 'moveItem') {
      moveItem(state, action.itemId, action.fromIndex, action.toIndex, action.fromParent, action.toParent);
    } else if (action.type === 'syncTree') {
      syncTree(state, action.flattened);
    } else if (action.type === 'createValueSet') {
      createValueSet(state, action.itemId, action.entries);
    } else if (action.type === 'setValueSetEntries') {
      setValueSetEntries(state, action.valueSetId, action.entries);
    } else if (action.type === 'addValueSetEntry') {
      addValueSetEntry(state, action.valueSetId, action.entry, action.insertAfterIndex);
    } else if (action.type === 'updateValueSetEntry') {
      updateValueSetEntry(state, action.valueSetId, action.index, action.entry);
    } else if (action.type === 'updateValueSetEntryLabel') {
      updateValueSetEntryLabel(state, action.valueSetId, action.index, action.text, action.language);
    } else if (action.type === 'deleteValueSetentry') {
      deleteValueSetEntry(state, action.valueSetId, action.index);
    } else if (action.type === 'moveValueSetEntry') {
      moveValueSetEntry(state, action.valueSetId, action.from, action.to);
    } else if (action.type === 'setGlobalValueSetName') {
      setGlobalValueSetName(state, action.valueSetId, action.name);
    } else if (action.type === 'deleteGlobalValueSet') {
      deleteGlobalValueSet(state, action.valueSetId);
    } else if (action.type === 'deleteLocalValueSet') {
      deleteLocalValueSet(state, action.valueSetId);
    } else if (action.type === 'setMetadataValue') {
      setMetadataValue(state, action.attr, action.value);
    } else if (action.type === 'setContextValue') {
      setContextValue(state, action.name, action.value);
    } else if (action.type === 'createVariable') {
      createVariable(state, action.context, action.insertAfterIndex);
    } else if (action.type === 'createScopedExpressionVariable') {
      createScopedExpressionVariable(state, action.rowgroupId, action.callbacks ?? callbacks);
    } else if (action.type === 'updateContextVariable') {
      updateContextVariable(state, action.variableId, action.contextType, action.defaultValue);
    } else if (action.type === 'updateExpressionVariable') {
      updateExpressionVariable(state, action.variableId, action.expression);
    } else if (action.type === 'updateVariablePublishing') {
      updateVariablePublishing(state, action.variableId, action.published);
    } else if (action.type === 'updateVariableDescription') {
      updateVariableDescription(state, action.variableId, action.description);
    } else if (action.type === 'deleteVariable') {
      deleteVariable(state, action.variableId);
    } else if (action.type === 'moveVariable') {
      moveVariable(state, action.name, action.toFilteredIndex, action.context);
    } else if (action.type === 'addLanguage') {
      addLanguage(state, action.language, action.copyFrom);
    } else if (action.type === 'deleteLanguage') {
      deleteLanguage(state, action.language);
    } else if (action.type === 'setRevision') {
      console.log('>> SET REV', action.revision);
      setRevision(state, action.revision);
    } else if (action.type === 'setForm') {
      setForm(state, action.form, action.tagName);
    } else if (action.type === 'applyItemChanges') {
      applyItemChanges(state, action.newState);
    } else if (action.type === 'applyListChanges') {
      applyListChanges(state, action.newState);
    } else if (action.type === 'applyVariableChanges') {
      applyVariableChanges(state, action.newState);
    } else if (action.type === 'applyVariableList') {
      applyVariableList(state, action.variables);
    } else if (action.type === 'applyFormChanges') {
      applyFormChanges(state, action.newState);
    } else if (action.type === 'applyTranslations') {
      applyTranslations(state, action.translations, action.sourceLanguage, action.targetLanguage);
    } else if (action.type === 'removeAITranslation') {
      removeAITranslation(state, action.entryId, action.targetLanguage);
    }
  });

  return newState;
}
