from __future__ import annotations

import json
import re

from .models import Entity, NeighborsResult, PathResult, Relation, Subgraph

DIAGRAM_FORMATS = ("json", "mermaid", "dot")
_MERMAID_UNSAFE = re.compile(r'["#&<>()\[\]{}|`\x00-\x1f\x7f\u2028\u2029]')
_DOT_UNSAFE = re.compile(r'[\\"\n\r]')
_DOT_CODES = {"\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r"}
_MERMAID_MARKS = {"start": "stroke-width:3px", "finish": "stroke-width:3px,stroke-dasharray:5 5"}
_DOT_MARKS = {"start": "style=bold", "finish": "peripheries=2"}


def _walked(
    result: NeighborsResult | PathResult,
) -> tuple[list[Entity], dict[str, str], list[Relation], list[tuple[str, str]]]:
    """The entities, their safe node ids, the relations, and the marked ends of a walk, all in id order.

    @param result (NeighborsResult | PathResult): the walk.
    @return (tuple[list[Entity], dict[str, str], list[Relation], list[tuple[str, str]]]): the entities by id, each
        entity id's node id (n0, n1, ...), the relations between them by id, and each end's mark and entity id.
    """
    if isinstance(result, NeighborsResult):
        entities = [result.start, *(n.entity for n in result.neighbors)]
        relations = result.relations
        ends = [("start", result.start.id)]
    else:
        entities = [result.start, result.end, *(s.entity for s in result.steps)]
        relations = [s.relation for s in result.steps]
        ends = [("start", result.start.id), ("finish", result.end.id)]
    by_id = {e.id: e for e in sorted(entities, key=lambda e: e.id)}
    names = {eid: f"n{i}" for i, eid in enumerate(by_id)}
    edges = {r.id: r for r in relations if r.from_entity in names and r.to_entity in names}
    return list(by_id.values()), names, [edges[rid] for rid in sorted(edges)], ends


def _mermaid(text: str) -> str:
    """Escape text for a quoted Mermaid label, writing each special character as its #code; entity.

    @param text (str): the text.
    @return (str): the escaped text.
    """
    return _MERMAID_UNSAFE.sub(lambda m: f"#{ord(m.group())};", text)


def _dot(text: str) -> str:
    """Escape text for a quoted DOT string with backslashes.

    @param text (str): the text.
    @return (str): the escaped text.
    """
    return _DOT_UNSAFE.sub(lambda m: _DOT_CODES[m.group()], text)


def neighbors_mermaid(result: NeighborsResult | PathResult) -> str:
    """Render a neighbors or path result as a Mermaid flowchart, nodes and edges in id order, the ends marked.

    @param result (NeighborsResult | PathResult): the walk, from graph.neighbors or graph.find_path.
    @return (str): the flowchart text.
    """
    entities, names, edges, ends = _walked(result)
    lines = ["flowchart LR"]
    lines += [f'    {names[e.id]}["{_mermaid(e.name)} ({_mermaid(e.type)})"]' for e in entities]
    lines += [f'    {names[r.from_entity]} -->|"{_mermaid(r.type)}"| {names[r.to_entity]}' for r in edges]
    for mark, eid in ends:
        lines += [f"    classDef {mark} {_MERMAID_MARKS[mark]}", f"    class {names[eid]} {mark}"]
    return "\n".join(lines)


def neighbors_dot(result: NeighborsResult | PathResult) -> str:
    """Render a neighbors or path result as a Graphviz DOT digraph, nodes and edges in id order, the ends marked.

    @param result (NeighborsResult | PathResult): the walk, from graph.neighbors or graph.find_path.
    @return (str): the digraph text.
    """
    entities, names, edges, ends = _walked(result)
    lines = ["digraph {"]
    for e in entities:
        attrs = "".join(f", {_DOT_MARKS[mark]}" for mark, eid in ends if eid == e.id)
        lines.append(f'    "{names[e.id]}" [label="{_dot(e.name)} ({_dot(e.type)})"{attrs}];')
    lines += [f'    "{names[r.from_entity]}" -> "{names[r.to_entity]}" [label="{_dot(r.type)}"];' for r in edges]
    lines.append("}")
    return "\n".join(lines)


def subgraph_mermaid(result: Subgraph) -> str:
    """Render a collected subgraph as a Mermaid flowchart in stable id order.

    @param result (Subgraph): the collected graph.
    @return (str): the flowchart text.
    """
    entities = sorted(result.entities, key=lambda e: e.id)
    names = {e.id: f"n{i}" for i, e in enumerate(entities)}
    relations = sorted(
        (r for r in result.relations if r.from_entity in names and r.to_entity in names), key=lambda r: r.id
    )
    lines = ["flowchart LR"]
    lines.extend(f'    {names[e.id]}["{_mermaid(e.name)} ({_mermaid(e.type)})"]' for e in entities)
    lines.extend(f'    {names[r.from_entity]} -->|"{_mermaid(r.type)}"| {names[r.to_entity]}' for r in relations)
    return "\n".join(lines)


def subgraph_dot(result: Subgraph) -> str:
    """Render a collected subgraph as a Graphviz DOT digraph in stable id order.

    @param result (Subgraph): the collected graph.
    @return (str): the digraph text.
    """
    entities = sorted(result.entities, key=lambda e: e.id)
    names = {e.id: f"n{i}" for i, e in enumerate(entities)}
    relations = sorted(
        (r for r in result.relations if r.from_entity in names and r.to_entity in names), key=lambda r: r.id
    )
    lines = ["digraph {"]
    lines.extend(f'    "{names[e.id]}" [label="{_dot(e.name)} ({_dot(e.type)})"];' for e in entities)
    lines.extend(f'    "{names[r.from_entity]}" -> "{names[r.to_entity]}" [label="{_dot(r.type)}"];' for r in relations)
    lines.append("}")
    return "\n".join(lines)


def graph_html(data: dict) -> str:
    """Render graph data as a self-contained interactive HTML file.

    @param data (dict): graph records serialized as JSON-compatible values.
    @return (str): a standalone HTML document.
    """
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    return "\n".join(
        [
            "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>",
            "<title>SelfGraph</title>",
            "<style>body{margin:0;background:#111827;color:#e5e7eb;font:14px system-ui}",
            "main{display:grid;grid-template-columns:3fr 1fr;height:100vh}",
            "svg{width:100%;height:100%;background:#0b1220}",
            "aside{overflow:auto;padding:1rem;border-left:1px solid #374151}",
            "line{stroke:#64748b;stroke-width:2}circle{stroke:#fff;stroke-width:2;cursor:pointer}",
            "text{fill:#e5e7eb;font-size:12px;pointer-events:none}.edge{fill:#94a3b8}",
            "pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>",
            "<main><svg id=g></svg><aside><h2>SelfGraph</h2>",
            "<p>Click a node or edge to inspect its records.</p><pre id=d></pre></aside></main>",
            "<script>",
            f"const data={payload};",
            "const svg=document.querySelector('#g'),detail=document.querySelector('#d');",
            "const ns='http://www.w3.org/2000/svg';",
            "const ents=data.entities||[],rels=data.relations||[];",
            "const records=[...ents,...(data.preferences||[]),...(data.decisions||[])];",
            "const pos=new Map(records.map((x,i)=>[x.id,{x:100+(i%6)*145,y:90+Math.floor(i/6)*105}]));",
            "for(let tick=0;tick<60;tick++){for(let i=0;i<records.length;i++){",
            "const a=pos.get(records[i].id);for(let j=i+1;j<records.length;j++){",
            "const b=pos.get(records[j].id),dx=a.x-b.x,dy=a.y-b.y,d=Math.max(1,Math.hypot(dx,dy));",
            "const f=700/(d*d);a.x+=dx*f;a.y+=dy*f;b.x-=dx*f;b.y-=dy*f}}",
            "for(const r of rels){const a=pos.get(r.from_entity),b=pos.get(r.to_entity);",
            "if(a&&b){const dx=b.x-a.x,dy=b.y-a.y,d=Math.max(1,Math.hypot(dx,dy)),f=(d-150)*.002;",
            "a.x+=dx*f;a.y+=dy*f;b.x-=dx*f;b.y-=dy*f}}}",
            "function el(t,a){const n=document.createElementNS(ns,t);",
            "for(const k in a)n.setAttribute(k,a[k]);return n}",
            "for(const r of rels){const a=pos.get(r.from_entity),b=pos.get(r.to_entity);",
            "if(a&&b){const l=el('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y});",
            "l.setAttribute('stroke',r.invalidated_by?'#a78bfa':r.certifications?.length?'#facc15':'#64748b');",
            "if(r.invalidated_by)l.setAttribute('stroke-dasharray','6 4');",
            "l.onclick=()=>detail.textContent=JSON.stringify(r,null,2);svg.append(l);",
            "const t=el('text',{x:(a.x+b.x)/2,y:(a.y+b.y)/2,class:'edge'});",
            "t.textContent=r.type;svg.append(t)}}",
            "for(const e of records){const p=pos.get(e.id);",
            "let h=0;for(const ch of String(e.type||e.stance||e.status||'record'))h=(h*31+ch.charCodeAt(0))>>>0;",
            "const c=el('circle',{cx:p.x,cy:p.y,r:30,fill:'#'+h.toString(16).slice(-6).padStart(6,'5')});",
            "c.onclick=()=>detail.textContent=JSON.stringify(e,null,2);svg.append(c);",
            "const t=el('text',{x:p.x,y:p.y+45,'text-anchor':'middle'});",
            "t.textContent=e.name||e.title||e.id;svg.append(t)}</script>",
        ]
    )
