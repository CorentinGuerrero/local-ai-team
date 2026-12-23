// What one JavaScript, TypeScript or Vue file declares, imports and uses, read from its syntax only.
// Nothing is executed, and no configuration or plugin of the analysed repository is loaded.
import { parse, type ParserPlugin } from '@babel/parser';

export interface Declaration { name: string; kind: string; line: number; end: number }
/** A name of the file, or of another module when `from` is set. `*` is the whole module. */
export interface Export { name: string; local?: string; from?: string; imported?: string; line: number }
/** `member` is the property read on a whole module, as in `api.load()`. */
export interface Use { line: number; member?: string }
export interface Import { from: string; imported: string; local?: string; line: number; uses: Use[] }
export interface FileFacts {
  declarations: Declaration[];
  exports: Export[];
  imports: Import[];
  /** Uses, inside the file, of its own top-level names. */
  local: Record<string, Use[]>;
  /** Its exports cannot all be read from its syntax, as with CommonJS. */
  open?: boolean;
}
type Node = { type: string; loc?: { start: { line: number }; end: { line: number } } | null; [key: string]: any };

export const codePattern = /\.(?:[cm]?[jt]sx?|vue)$/;
const isNode = (value: unknown): value is Node => Boolean(value) && typeof (value as Node).type === 'string';
const lineOf = (node: Node) => node.loc?.start.line ?? 0;
const literal = (node: Node | undefined): string | undefined => node?.type === 'StringLiteral' ? node.value
  : node?.type === 'TemplateLiteral' && node.quasis.length === 1 ? node.quasis[0].value.cooked : undefined;
const nameOf = (node: Node) => String(node.type === 'StringLiteral' ? node.value : node.name);
const children = (node: Node) => Object.entries(node).filter(([key]) => key !== 'loc' && !/[cC]omments$/.test(key))
  .flatMap(([, value]) => Array.isArray(value) ? value : [value]).filter(isNode);

function patternNames(node: Node | null | undefined): string[] {
  switch (node?.type) {
    case 'Identifier': return [node.name];
    case 'ObjectPattern': return node.properties.flatMap((item: Node) => patternNames(item.type === 'RestElement' ? item.argument : item.value));
    case 'ArrayPattern': return node.elements.flatMap(patternNames);
    case 'AssignmentPattern': return patternNames(node.left);
    case 'RestElement': return patternNames(node.argument);
    case 'TSParameterProperty': return patternNames(node.parameter);
    default: return [];
  }
}

const kinds: Record<string, string> = { FunctionDeclaration: 'fonction', TSDeclareFunction: 'fonction', ClassDeclaration: 'classe',
  TSInterfaceDeclaration: 'interface', TSTypeAliasDeclaration: 'type', TSEnumDeclaration: 'enum' };
function declared(node: Node): { name: string; kind: string }[] {
  if (node.type === 'VariableDeclaration') return node.declarations.flatMap((item: Node) => {
    const kind = /Function/.test(item.init?.type ?? '') ? 'fonction' : 'variable';
    return patternNames(item.id).map(name => ({ name, kind }));
  });
  return kinds[node.type] && node.id ? [{ name: node.id.name, kind: kinds[node.type] }] : [];
}

/** The module of `import('x')`, `await import('x')` or `require('x')`. */
function loaded(node: Node | null | undefined): string | undefined {
  const call = node?.type === 'AwaitExpression' ? node.argument : node;
  if (call?.type === 'ImportExpression') return literal(call.source);
  return call?.type === 'CallExpression' && (call.callee.type === 'Import' || (call.callee.type === 'Identifier' && call.callee.name === 'require'))
    ? literal(call.arguments[0]) : undefined;
}

// Keeps the line numbers of the component: everything outside its scripts becomes blank lines.
function vueParts(source: string) {
  let script = '';
  let last = 0;
  let setup = false;
  const blank = (text: string) => text.replace(/[^\n]/g, '');
  for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/g)) {
    const start = match.index + match[0].indexOf('>') + 1;
    setup ||= /\bsetup\b/.test(match[1]);
    script += blank(source.slice(last, start)) + match[2] + ';';
    last = start + match[2].length;
  }
  const open = /^<template\b[^>]*>/m.exec(source);
  const end = source.lastIndexOf('</template>');
  return { script, setup, template: open && end > open.index ? blank(source.slice(0, open.index)) + source.slice(open.index, end) : '' };
}

export function readFacts(path: string, source: string): FileFacts {
  const vue = path.endsWith('.vue') ? vueParts(source) : undefined;
  const plugins: ParserPlugin[] = [];
  if (vue || /\.[cm]?tsx?$/.test(path)) plugins.push('typescript', 'decorators-legacy');
  else plugins.push('decorators-legacy');
  if (/\.(?:[cm]?js|jsx|tsx)$/.test(path)) plugins.push('jsx');
  const { program } = parse(vue ? vue.script : source, { sourceType: 'unambiguous', plugins, errorRecovery: true, attachComment: false,
    allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowImportExportEverywhere: true, allowUndeclaredExports: true }) as unknown as { program: Node };

  const facts: FileFacts = { declarations: [], exports: [], imports: [], local: {} };
  // Names of the module scope: imports first, then its own declarations.
  const imported = new Map<string, Import>();
  const own = new Set<string>();
  const addImport = (from: string, name: string, node: Node, local?: string) => {
    const entry: Import = { from, imported: name, ...(local ? { local } : {}), line: lineOf(node), uses: [] };
    facts.imports.push(entry);
    if (local) imported.set(local, entry);
  };
  const declare = (node: Node) => {
    for (const { name, kind } of declared(node)) {
      facts.declarations.push({ name, kind, line: lineOf(node), end: node.loc?.end.line ?? lineOf(node) });
      own.add(name);
    }
  };
  // `const { a } = await import('x')` and `const x = require('x')` name what they take from the module.
  const readLoaded = (node: Node) => {
    if (node.type !== 'VariableDeclaration') return false;
    let found = false;
    for (const item of node.declarations) {
      const from = loaded(item.init);
      if (!from) continue;
      if (item.id.type === 'Identifier') addImport(from, '*', item, item.id.name);
      else if (item.id.type === 'ObjectPattern') {
        for (const property of item.id.properties) {
          if (property.type === 'ObjectProperty' && !property.computed) addImport(from, nameOf(property.key), property, patternNames(property.value)[0]);
        }
      } else continue;
      found = true;
    }
    return found;
  };
  for (const node of program.body as Node[]) {
    const line = lineOf(node);
    if (node.type === 'ImportDeclaration') {
      if (!node.specifiers.length) addImport(node.source.value, '', node);
      for (const item of node.specifiers) {
        addImport(node.source.value, item.type === 'ImportDefaultSpecifier' ? 'default' : item.type === 'ImportNamespaceSpecifier' ? '*' : nameOf(item.imported), item, item.local.name);
      }
    } else if (node.type === 'ExportAllDeclaration') facts.exports.push({ name: '*', from: node.source.value, imported: '*', line });
    else if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration) {
        declare(node.declaration);
        for (const { name } of declared(node.declaration)) facts.exports.push({ name, local: name, line });
      }
      for (const item of node.specifiers) {
        const name = nameOf(item.exported);
        if (!node.source) facts.exports.push({ name, local: nameOf(item.local), line: lineOf(item) });
        else facts.exports.push({ name, from: node.source.value, imported: item.type === 'ExportNamespaceSpecifier' ? '*' : item.local ? nameOf(item.local) : 'default', line: lineOf(item) });
      }
    } else if (node.type === 'ExportDefaultDeclaration') {
      declare(node.declaration);
      const local = node.declaration.id?.name ?? (node.declaration.type === 'Identifier' ? node.declaration.name : undefined);
      facts.exports.push({ name: 'default', ...(local ? { local } : {}), line });
    } else if (node.type === 'TSExportAssignment' || (node.type === 'TSImportEqualsDeclaration')) facts.open = true;
    else if (!readLoaded(node)) declare(node);
  }
  if (vue) facts.exports = [...facts.exports.filter(item => item.name !== 'default'), { name: 'default', line: 1 }];
  if (path.includes('.d.')) facts.open = true;

  const use = (name: string, line: number, member?: string) => {
    const entry = imported.get(name);
    const item = member ? { line, member } : { line };
    if (entry) entry.uses.push(item);
    else if (own.has(name)) (Object.hasOwn(facts.local, name) ? facts.local[name] : facts.local[name] = []).push(item);
  };
  const functionLike = /Function|ObjectMethod|ClassMethod|ClassPrivateMethod/;
  function visit(node: Node, hidden: Set<string>, top = false): void {
    let scope = hidden;
    const hide = (names: string[]) => {
      if (!names.length) return;
      if (scope === hidden) scope = new Set(hidden);
      for (const name of names) scope.add(name);
    };
    const all = (nodes: (Node | null | undefined)[]) => { for (const item of nodes) if (item) visit(item, scope); };
    if (functionLike.test(node.type) && node.params) {
      hide(node.params.flatMap(patternNames));
      if (node.type === 'FunctionExpression' && node.id) hide([node.id.name]);
    }
    if (node.type === 'CatchClause') hide(patternNames(node.param));
    if (node.type === 'ForStatement' && node.init) hide(declared(node.init).map(item => item.name));
    if (/^For(?:In|Of)Statement$/.test(node.type)) hide(declared(node.left).map(item => item.name));
    if (!top && (node.type === 'BlockStatement' || node.type === 'StaticBlock' || node.type === 'SwitchStatement')) {
      const body: Node[] = node.type === 'SwitchStatement' ? node.cases.flatMap((item: Node) => item.consequent) : node.body;
      for (const item of body) {
        // Names taken from a module loaded inside a function are followed like top-level imports.
        if (readLoaded(item)) continue;
        hide(declared(item).map(entry => entry.name));
      }
    }
    switch (node.type) {
      case 'ImportDeclaration': case 'ExportAllDeclaration': return;
      case 'ExportNamedDeclaration': if (node.declaration) visit(node.declaration, scope); return;
      case 'Identifier': case 'JSXIdentifier':
        if (!scope.has(node.name)) use(node.name, lineOf(node));
        return all([node.typeAnnotation]);
      case 'MemberExpression': case 'OptionalMemberExpression': case 'TSQualifiedName': case 'JSXMemberExpression': {
        const object = node.object ?? node.left;
        const property = node.property ?? node.right;
        if (/Identifier$/.test(object.type) && !scope.has(object.name)) {
          use(object.name, lineOf(property), node.computed ? literal(property) : property.name);
        } else visit(object, scope);
        if (node.computed) visit(property, scope);
        return;
      }
      case 'JSXAttribute': return all([node.value]);
      case 'JSXOpeningElement': case 'JSXClosingElement':
        // A lowercase tag is an HTML element.
        if (node.type === 'JSXOpeningElement' && !(node.name.type === 'JSXIdentifier' && /^[a-z]/.test(node.name.name))) visit(node.name, scope);
        return all([...(node.attributes || []), node.typeParameters]);
      case 'TSImportType': {
        // `import('./types').Task`
        const from = literal(node.argument?.type === 'TSLiteralType' ? node.argument.literal : node.argument);
        let first = node.qualifier;
        while (first?.type === 'TSQualifiedName') first = first.left;
        if (from) facts.imports.push({ from, imported: first?.name ?? '*', line: lineOf(node), uses: [] });
        return all([node.typeParameters, node.typeArguments]);
      }
      case 'LabeledStatement': return all([node.body]);
      case 'BreakStatement': case 'ContinueStatement': case 'MetaProperty': return;
      case 'VariableDeclarator': visitPattern(node.id, scope); return all([node.init]);
      case 'ImportExpression': case 'CallExpression': case 'NewExpression': {
        const from = loaded(node);
        if (from && !facts.imports.some(item => item.from === from && item.imported !== '')) addImport(from, '', node);
        // A file started or read through its address, as in `new URL('./worker.js', import.meta.url)`.
        if (node.type === 'NewExpression' && node.callee.name === 'URL' && node.arguments[1]?.type === 'MemberExpression') {
          const target = literal(node.arguments[0]);
          if (target && /^\.{1,2}\//.test(target)) addImport(target, '', node);
        }
        break;
      }
    }
    if (functionLike.test(node.type) && node.params) {
      for (const item of node.params) visitPattern(item, scope);
      return all([...(node.decorators || []), node.computed ? node.key : null, node.returnType, node.predicate, node.body]);
    }
    // The name of a property, a method or a declaration is not a use.
    const skipped = [node.computed ? undefined : node.key, node.id && kinds[node.type] ? node.id : undefined,
      /^Class|^TS(?:Interface|TypeAlias|Enum|Module|EnumMember)/.test(node.type) ? node.id : undefined, node.type === 'TSTypeParameter' ? node.name : undefined];
    for (const item of children(node)) if (!skipped.includes(item)) visit(item, scope);
  }
  function visitPattern(node: Node | null | undefined, scope: Set<string>) {
    if (!node) return;
    for (const item of [node.typeAnnotation, ...(node.decorators || [])]) if (item) visit(item, scope);
    if (node.type === 'AssignmentPattern') { visitPattern(node.left, scope); visit(node.right, scope); }
    else if (node.type === 'ObjectPattern') for (const item of node.properties) {
      if (item.computed) visit(item.key, scope);
      visitPattern(item.type === 'RestElement' ? item.argument : item.value, scope);
    } else if (node.type === 'ArrayPattern') for (const item of node.elements) visitPattern(item, scope);
    else if (node.type === 'TSParameterProperty') visitPattern(node.parameter, scope);
  }
  for (const node of program.body as Node[]) visit(node, new Set(), true);

  if (vue?.setup && vue.template) {
    const lines = vue.template.split('\n');
    for (const name of [...imported.keys(), ...own]) {
      const kebab = name.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase();
      const pattern = new RegExp('(?<![\\w$.\'-])' + name.replace(/\$/g, '\\$') + '(?![\\w$-])' + (/^[A-Z]/.test(name) ? '|<' + kebab + '(?![\\w-])' : ''));
      lines.forEach((text, index) => {
        // Outside a tag, plain words are text for the reader: only expressions and tags count.
        const code = (text.match(/<\/?[\w-]+|[:@#\w.-]+="[^"]*"|\{\{.*?\}\}/g) || []).filter(part => !/^[a-z][\w-]*=/.test(part) || /^v-/.test(part)).join(' ');
        if (pattern.test(code)) use(name, index + 1);
      });
    }
  }
  if (/\bmodule\.exports\b|\bexports\.\w/.test(source) && !facts.exports.length) facts.open = true;
  return facts;
}
