// Utilidad de pruebas (no es una prueba): inventario de datos que entran en HTML construido como texto sin pasar por una función de escape,
// y de `href` construidos con datos sin comprobar el esquema. Analiza los <script> de los .astro y los .ts con el compilador de TypeScript.
// Es una comprobación heurística del código: no cubre asignaciones por DOM (`a.href = …`) ni `set:html` del servidor.
import fs from 'node:fs';
import ts from 'typescript';

const ESCAPES = /^(escapeHtml|escapeHtmlAttr|esc|escHtml|escAttr|fvEscapeHtml|nfEscapeHtml|escapeHtmlNav|jsonLd|encodeURIComponent|encodeURI|Number|parseInt|parseFloat|safeUrl)$/;
const NUMERICOS = /^(toFixed|getTime|getFullYear|getMonth|getDate|indexOf|findIndex)$/;
const FORMATEADORES = /^(fmt|eur|moneyFmt|numberFmt)$/;
const PARECE_HTML = /<\/?[a-zA-Z!]|=\\?["']$|\s[a-z-]+="[^"]*$/;

function bloques(src, esAstro) {
  if (!esAstro) return [{ code: src, inicio: 1 }];
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(src))) {
    if (/application\/(ld\+)?json/.test(m[1]) || !m[2].trim()) continue;
    out.push({ code: m[2], inicio: src.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length });
  }
  return out;
}

/** Devuelve [{ linea, motivo, texto }] con cada expresión que llega a HTML sin escapar. */
export function inventarioHtml(archivo) {
  const hallazgos = [];
  for (const b of bloques(fs.readFileSync(archivo, 'utf8'), archivo.endsWith('.astro'))) {
    const sf = ts.createSourceFile('x.ts', b.code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const decls = new Map();
    const funcs = new Map();
    const asignaciones = [];
    (function visitar(n) {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
        if (!decls.has(n.name.text)) decls.set(n.name.text, []);
        decls.get(n.name.text).push(n);
        if (n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) funcs.set(n.name.text, n.initializer);
      }
      if (ts.isFunctionDeclaration(n) && n.name) funcs.set(n.name.text, n);
      if (ts.isBinaryExpression(n) && ts.isIdentifier(n.left) && [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken].includes(n.operatorToken.kind)) asignaciones.push(n);
      ts.forEachChild(n, visitar);
    })(sf);

    const contiene = (a, n) => a.pos <= n.pos && a.end >= n.end;
    const esFuncion = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n);
    function resolver(id) {
      let mejor = null;
      let tam = Infinity;
      for (const d of decls.get(id.text) ?? []) {
        let s = d.parent;
        while (s && !ts.isBlock(s) && !ts.isSourceFile(s) && !ts.isArrowFunction(s) && !ts.isForOfStatement(s) && !ts.isForStatement(s)) s = s.parent;
        if (s && contiene(s, id) && s.end - s.pos < tam) { mejor = { d, s }; tam = s.end - s.pos; }
      }
      for (let p = id.parent; p; p = p.parent) {
        if (esFuncion(p) && p.parameters.some((x) => x.name.getText(sf).split(/[^\w$]+/).includes(id.text)) && (!mejor || p.end - p.pos < tam)) return { parametro: true };
      }
      return mejor;
    }
    /** Segundo parámetro del callback de map/forEach: es el índice. */
    function esIndice(id) {
      for (let p = id.parent; p; p = p.parent) {
        if (esFuncion(p) && p.parameters[1]?.name.getText(sf) === id.text) {
          const c = p.parent;
          return Boolean(c && ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && /^(map|forEach)$/.test(c.expression.name.text));
        }
      }
      return false;
    }
    const pila = new Set();
    function retornos(fn) {
      if (fn.body && !ts.isBlock(fn.body)) return [fn.body];
      const out = [];
      (function v(n) {
        if (n !== fn && esFuncion(n)) return;
        if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
        ts.forEachChild(n, v);
      })(fn);
      return out;
    }
    function funcionSegura(fn) {
      if (pila.has(fn)) return true;
      pila.add(fn);
      const r = retornos(fn).every(segura);
      pila.delete(fn);
      return r;
    }
    const porNombre = (nombre) => (ESCAPES.test(nombre) ? true : funcs.has(nombre) ? funcionSegura(funcs.get(nombre)) : false);
    function segura(e) {
      if (!e) return true;
      const K = ts.SyntaxKind;
      if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e) || [K.TrueKeyword, K.FalseKeyword, K.NullKeyword].includes(e.kind)) return true;
      if (ts.isIdentifier(e)) {
        if (e.text === 'undefined' || esIndice(e)) return true;
        const r = resolver(e);
        if (!r || r.parametro) return false;
        if (pila.has(r.d)) return true;
        pila.add(r.d);
        let ok = !r.d.initializer || segura(r.d.initializer);
        if (!(r.d.parent.flags & ts.NodeFlags.Const)) ok = ok && asignaciones.filter((a) => a.left.text === e.text && contiene(r.s, a)).every((a) => segura(a.right));
        pila.delete(r.d);
        return ok;
      }
      if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) return segura(e.expression);
      if (ts.isTemplateExpression(e)) return e.templateSpans.every((s) => segura(s.expression));
      if (ts.isConditionalExpression(e)) return segura(e.whenTrue) && segura(e.whenFalse);
      if (ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e)) return true;
      if (ts.isBinaryExpression(e)) {
        const op = e.operatorToken.kind;
        if (op === K.AmpersandAmpersandToken) return segura(e.right);
        if ([K.PlusToken, K.BarBarToken, K.QuestionQuestionToken].includes(op)) return segura(e.left) && segura(e.right);
        return true; // comparaciones y aritmética
      }
      if (ts.isPropertyAccessExpression(e)) return e.name.text === 'length' || e.name.text === 'size';
      if (ts.isArrayLiteralExpression(e)) return e.elements.every(segura);
      if (!ts.isCallExpression(e)) return false;
      const c = e.expression;
      if (ts.isIdentifier(c)) return porNombre(c.text);
      if (ts.isParenthesizedExpression(c) && esFuncion(c.expression)) return funcionSegura(c.expression);
      if (!ts.isPropertyAccessExpression(c)) return false;
      const m = c.name.text;
      const o = c.expression;
      if (NUMERICOS.test(m) || (ts.isIdentifier(o) && o.text === 'Math')) return true;
      if (m === 'format') return ts.isIdentifier(o) && FORMATEADORES.test(o.text);
      if (m === 'map') {
        const f = e.arguments[0];
        if (f && esFuncion(f)) return funcionSegura(f);
        return Boolean(f && ts.isIdentifier(f) && porNombre(f.text));
      }
      if (['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'].includes(m)) return ts.isNewExpression(o) || segura(o);
      if (['join', 'filter', 'slice', 'sort', 'reverse', 'toString', 'padStart', 'replace'].includes(m)) return segura(o);
      return false;
    }
    /** Valor admisible como `href` completo: `safeUrl(…)`, un literal o una ruta propia. */
    function enlaceSeguro(x) {
      if (ts.isCallExpression(x) && ts.isIdentifier(x.expression)) return x.expression.text === 'safeUrl';
      if (ts.isStringLiteralLike(x)) return true;
      if (ts.isTemplateExpression(x)) return x.head.text.startsWith('/');
      if (ts.isConditionalExpression(x)) return enlaceSeguro(x.whenTrue) && enlaceSeguro(x.whenFalse);
      if (ts.isIdentifier(x)) {
        const d = resolver(x)?.d?.initializer;
        return Boolean(d && enlaceSeguro(d));
      }
      return false;
    }
    const vistos = new Set();
    function anotar(expr, motivo) {
      const clave = `${motivo}:${expr.pos}`;
      if (vistos.has(clave)) return;
      vistos.add(clave);
      hallazgos.push({ linea: b.inicio + sf.getLineAndCharacterOfPosition(expr.getStart(sf)).line, motivo, texto: expr.getText(sf).replace(/\s+/g, ' ').slice(0, 90) });
    }
    function culpables(e) {
      if (segura(e)) return;
      if (ts.isParenthesizedExpression(e)) return culpables(e.expression);
      if (ts.isTemplateExpression(e)) return e.templateSpans.forEach((s) => culpables(s.expression));
      if (ts.isConditionalExpression(e)) { culpables(e.whenTrue); culpables(e.whenFalse); return undefined; }
      if (ts.isBinaryExpression(e)) { if (e.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) culpables(e.left); culpables(e.right); return undefined; }
      if (ts.isCallExpression(e)) {
        const c = e.expression;
        if (ts.isPropertyAccessExpression(c) && c.name.text === 'join') return culpables(c.expression);
        if (ts.isPropertyAccessExpression(c) && c.name.text === 'map' && e.arguments[0] && esFuncion(e.arguments[0])) return retornos(e.arguments[0]).forEach(culpables);
        if (ts.isParenthesizedExpression(c) && esFuncion(c.expression)) return retornos(c.expression).forEach(culpables);
      }
      return anotar(e, 'sin escapar');
    }
    function esHtml(t) {
      if (!ts.isTemplateExpression(t)) return false;
      if (/^[a-z]*[[.#]/i.test(t.head.text) && !t.getText(sf).includes('<')) return false; // selector CSS
      return PARECE_HTML.test(t.head.text) || t.templateSpans.some((s) => PARECE_HTML.test(s.literal.text));
    }
    (function visitar(n) {
      if (esHtml(n)) {
        let antes = n.head.text;
        for (const s of n.templateSpans) {
          culpables(s.expression);
          if (/\s(href|action|formaction)=["']$/.test(antes) && !enlaceSeguro(s.expression)) anotar(s.expression, 'href sin comprobar');
          if (/\son[a-z]+="[^"]*$/.test(antes)) anotar(s.expression, 'dato en un manejador');
          antes = s.literal.text;
        }
      }
      const mas = (x) => ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.PlusToken;
      if (mas(n) && !mas(n.parent)) {
        const partes = [];
        (function plano(x) { if (mas(x)) { plano(x.left); plano(x.right); } else partes.push(x); })(n);
        if (partes.some((p) => ts.isStringLiteralLike(p) && /<\/?[a-zA-Z]|="$/.test(p.text))) partes.forEach(culpables);
      }
      if (ts.isBinaryExpression(n) && ts.isPropertyAccessExpression(n.left) && /^(innerHTML|outerHTML)$/.test(n.left.name.text)
        && [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken].includes(n.operatorToken.kind)) culpables(n.right);
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'insertAdjacentHTML' && n.arguments[1]) culpables(n.arguments[1]);
      ts.forEachChild(n, visitar);
    })(sf);
  }
  return hallazgos.sort((a, b) => a.linea - b.linea);
}
