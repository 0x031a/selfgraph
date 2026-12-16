import { comparePy } from "./internal/py.js";
import type { Entity, NeighborsResult, PathResult, Relation, Subgraph } from "./models.js";

export const DIAGRAM_FORMATS = ["json", "mermaid", "dot"] as const;
export type DiagramFormat = (typeof DIAGRAM_FORMATS)[number];
// biome-ignore lint/suspicious/noControlCharactersInRegex: Mermaid labels write control characters as entity codes
const MERMAID_UNSAFE = /["#&<>()[\]{}|`\x00-\x1f\x7f\u2028\u2029]/g;
const DOT_UNSAFE = /[\\"\n\r]/g;
const DOT_CODES: Record<string, string> = { "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r" };
const MERMAID_MARKS = { start: "stroke-width:3px", finish: "stroke-width:3px,stroke-dasharray:5 5" } as const;
const DOT_MARKS = { start: "style=bold", finish: "peripheries=2" } as const;
type Mark = keyof typeof MERMAID_MARKS;

/**
 * The entities, their safe node ids, the relations, and the marked ends of a walk, all in id order.
 *
 * @param result (NeighborsResult | PathResult): the walk.
 * @return ({ entities: Entity[]; names: Map<string, string>; edges: Relation[]; ends: [Mark, string][] }): the
 *   entities by id, each entity id's node id (n0, n1, ...), the relations between them by id, and each end's mark
 *   and entity id.
 */
function walked(result: NeighborsResult | PathResult): {
  entities: Entity[];
  names: Map<string, string>;
  edges: Relation[];
  ends: [Mark, string][];
} {
  const near = "neighbors" in result;
  const all = near
    ? [result.start, ...result.neighbors.map((n) => n.entity)]
    : [result.start, result.end, ...result.steps.map((s) => s.entity)];
  const relations = near ? result.relations : result.steps.map((s) => s.relation);
  const ends: [Mark, string][] = near
    ? [["start", result.start.id]]
    : [
        ["start", result.start.id],
        ["finish", result.end.id],
      ];
  const byId = new Map([...all].sort((a, b) => comparePy(a.id, b.id)).map((e) => [e.id, e]));
  const names = new Map([...byId.keys()].map((id, i) => [id, `n${i}`]));
  const edges = new Map(
    relations.filter((r) => names.has(r.from_entity) && names.has(r.to_entity)).map((r) => [r.id, r]),
  );
  const sorted = [...edges.values()].sort((a, b) => comparePy(a.id, b.id));
  return { entities: [...byId.values()], names, edges: sorted, ends };
}

/**
 * Escape text for a quoted Mermaid label, writing each special character as its #code; entity.
 *
 * @param text (string): the text.
 * @return (string): the escaped text.
 */
const mermaid = (text: string): string => text.replace(MERMAID_UNSAFE, (c) => `#${c.codePointAt(0)};`);

/**
 * Escape text for a quoted DOT string with backslashes.
 *
 * @param text (string): the text.
 * @return (string): the escaped text.
 */
const dot = (text: string): string => text.replace(DOT_UNSAFE, (c) => DOT_CODES[c]!);

/**
 * Render a neighbors or path result as a Mermaid flowchart, nodes and edges in id order, the ends marked.
 *
 * @param result (NeighborsResult | PathResult): the walk, from graph.neighbors or graph.findPath.
 * @return (string): the flowchart text.
 */
export function neighborsMermaid(result: NeighborsResult | PathResult): string {
  const { entities, names, edges, ends } = walked(result);
  return [
    "flowchart LR",
    ...entities.map((e) => `    ${names.get(e.id)}["${mermaid(e.name)} (${mermaid(e.type)})"]`),
    ...edges.map((r) => `    ${names.get(r.from_entity)} -->|"${mermaid(r.type)}"| ${names.get(r.to_entity)}`),
    ...ends.flatMap(([mark, id]) => [
      `    classDef ${mark} ${MERMAID_MARKS[mark]}`,
      `    class ${names.get(id)} ${mark}`,
    ]),
  ].join("\n");
}

/**
 * Render a neighbors or path result as a Graphviz DOT digraph, nodes and edges in id order, the ends marked.
 *
 * @param result (NeighborsResult | PathResult): the walk, from graph.neighbors or graph.findPath.
 * @return (string): the digraph text.
 */
export function neighborsDot(result: NeighborsResult | PathResult): string {
  const { entities, names, edges, ends } = walked(result);
  const node = (e: Entity) => {
    const attrs = ends.filter(([, id]) => id === e.id).map(([mark]) => `, ${DOT_MARKS[mark]}`);
    return `    "${names.get(e.id)}" [label="${dot(e.name)} (${dot(e.type)})"${attrs.join("")}];`;
  };
  return [
    "digraph {",
    ...entities.map(node),
    ...edges.map((r) => `    "${names.get(r.from_entity)}" -> "${names.get(r.to_entity)}" [label="${dot(r.type)}"];`),
    "}",
  ].join("\n");
}

/**
 * Render a collected subgraph as Mermaid, ordered by record id.
 *
 * @param graph (Subgraph): the collected graph.
 * @return (string): Mermaid flowchart text.
 */
export function subgraphMermaid(graph: Subgraph): string {
  const entities = [...graph.entities].sort((a, b) => comparePy(a.id, b.id));
  const names = new Map(entities.map((e, i) => [e.id, `n${i}`]));
  const edges = [...graph.relations]
    .filter((r) => names.has(r.from_entity) && names.has(r.to_entity))
    .sort((a, b) => comparePy(a.id, b.id));
  return [
    "flowchart LR",
    ...entities.map((e) => `    ${names.get(e.id)}["${mermaid(e.name)} (${mermaid(e.type)})"]`),
    ...edges.map((r) => `    ${names.get(r.from_entity)} -->|"${mermaid(r.type)}"| ${names.get(r.to_entity)}`),
  ].join("\n");
}

/**
 * Render a collected subgraph as Graphviz DOT, ordered by record id.
 *
 * @param graph (Subgraph): the collected graph.
 * @return (string): DOT digraph text.
 */
export function subgraphDot(graph: Subgraph): string {
  const entities = [...graph.entities].sort((a, b) => comparePy(a.id, b.id));
  const names = new Map(entities.map((e, i) => [e.id, `n${i}`]));
  const edges = [...graph.relations]
    .filter((r) => names.has(r.from_entity) && names.has(r.to_entity))
    .sort((a, b) => comparePy(a.id, b.id));
  return [
    "digraph {",
    ...entities.map((e) => `    "${names.get(e.id)}" [label="${dot(e.name)} (${dot(e.type)})"];`),
    ...edges.map((r) => `    "${names.get(r.from_entity)}" -> "${names.get(r.to_entity)}" [label="${dot(r.type)}"];`),
    "}",
  ].join("\n");
}

/**
 * Render a graph subgraph as a standalone interactive HTML document.
 *
 * @param graph (Subgraph): the collected graph.
 * @return (string): a self-contained HTML document.
 */
export function graphHtml(graph: Subgraph): string {
  const data = JSON.stringify(graph).replaceAll("</", "<\\/");
  return `<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>
<title>SelfGraph</title><style>body{margin:0;background:#111827;color:#e5e7eb;font:14px system-ui}main{display:grid;grid-template-columns:3fr 1fr;height:100vh}svg{width:100%;height:100%;background:#0b1220}aside{overflow:auto;padding:1rem;border-left:1px solid #374151}line{stroke:#64748b;stroke-width:2}circle{stroke:#fff;stroke-width:2;cursor:pointer}text{fill:#e5e7eb;font-size:12px;pointer-events:none}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<main><svg id=g></svg><aside><h2>SelfGraph</h2><p>Click a node or edge to inspect records.</p><pre id=d></pre></aside></main><script>
const data=${data},svg=document.querySelector('#g'),detail=document.querySelector('#d'),ns='http://www.w3.org/2000/svg';
const records=[...data.entities,...data.preferences,...data.decisions],rels=data.relations,pos=new Map(records.map((x,i)=>[x.id,{x:100+(i%6)*145,y:90+Math.floor(i/6)*105}]));
function el(t,a){const n=document.createElementNS(ns,t);for(const k in a)n.setAttribute(k,a[k]);return n}
for(const r of rels){const a=pos.get(r.from_entity),b=pos.get(r.to_entity);if(a&&b){const l=el('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y});l.onclick=()=>detail.textContent=JSON.stringify(r,null,2);svg.append(l)}}
for(const e of records){const p=pos.get(e.id),c=el('circle',{cx:p.x,cy:p.y,r:30,fill:'#526777'});c.onclick=()=>detail.textContent=JSON.stringify(e,null,2);svg.append(c);const t=el('text',{x:p.x,y:p.y+45,'text-anchor':'middle'});t.textContent=e.name||e.title||e.id;svg.append(t)}</script>`;
}
