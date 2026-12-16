# @dialob/dialob-composer-material

## 0.0.23

### Patch Changes

- fixed setting context values when starting preview

## 0.0.22

### Patch Changes

- fixed the composer crashing on load in apps built with Vite 8 (`Calling require for "react"`)
- fixed the Translations dialog crashing in apps built with Vite 8

## 0.0.21

### Patch Changes

- added a label/id toggle to the navigation tree
- new variables that are renamed before the first save are no longer lost
- DEL editor support for the new date and time difference and conversion functions, with autocompletion for time units

## 0.0.20

### Patch Changes

- choice and variable list UX - added insert below button and drag-to-reorder, replacing the up/down arrows
- fixed table layout and inline id editing in choice and variable lists
- renaming an item or expression variable now updates the rules that reference it
- renaming a choice entry id now propagates to default values, rules, validations and variable expressions

## 0.0.19

### Patch Changes

- Format function support

## 0.0.18

### Patch Changes

- improved empty string handling - added clear button to text fields
- markdown editor improvements - toolbar and side-by-side view
- cell editing improvements for choice items and variables - expandable row editor and centralized save

## 0.0.17

### Patch Changes

- added read only rule
- added rowgroup scoped expression variables
- modified versions table to allow sorting

## 0.0.16

### Patch Changes

- added AI translation feature

## 0.0.15

### Patch Changes

- tree label improvements, item type subcategories and menu nesting

## 0.0.14

### Patch Changes

- added new default item types (hetu, ytunnus, iban)
- enabled conversion between group and rowgroup (multi-row)

## 0.0.13

### Patch Changes

- UX improvements for item highlighting, expanding and collapsing groups
- Added new Markdown editor, support for new markdown features like tables and callouts
- Added markdown help dialog
- Setting default active language
- New search match display, showing where the match was found

## 0.0.12

### Patch Changes

- form options saving feature, variable id editing improvements, bug fix for moving groups in tree

## 0.0.11

### Patch Changes

- fixed issues with duplicating items

## 0.0.10

### Patch Changes

- fix for removing default value

## 0.0.9

### Patch Changes

- replaced tree library, minor fixes and improvements

## 0.0.8

### Patch Changes

- Form saving fixes

## 0.0.7

### Patch Changes

- New saving logic in modal dialogs

## 0.0.6

### Patch Changes

- Additional extension points for composer

## 0.0.5

### Patch Changes

- Bugfix release

## 0.0.4

### Patch Changes

- reogranizing imports and fixing circular dependencies

## 0.0.3

### Patch Changes

- fixed item conversion

## 0.0.2

### Patch Changes

- b5846fb: Renamed packages @dialob/dialob-composer-material and @dialob/dialob-review-material
