/* Pure, document-relative one-dimensional sidebar layout. */
const gentzenSidebarLayout = (() => {
  const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
  const required = (rows,gap) => rows.reduce((s,r)=>s+r.h,0)+Math.max(0,rows.length-1)*gap;
  // Preserve order; clamp the selected card before propagating collisions.
  function move(rows,index,target,height,gap) {
    if(!rows.length) return [];
    height=Math.max(height,required(rows,gap));
    const result=rows.map(r=>({...r}));
    const before=required(rows.slice(0,index),gap)+(index?gap:0);
    const after=required(rows.slice(index+1),gap)+(index+1<rows.length?gap:0);
    result[index].y=clamp(target,before,height-after-rows[index].h);
    for(let i=index-1;i>=0;i--)
      result[i].y=Math.min(rows[i].y,result[i+1].y-gap-result[i].h);
    for(let i=index+1;i<rows.length;i++)
      result[i].y=Math.max(rows[i].y,result[i-1].y+result[i-1].h+gap);
    // Repair boundaries when heights or available space change.
    let cursor=0;
    for(const r of result){r.y=Math.max(cursor,r.y);cursor=r.y+r.h+gap;}
    cursor=height;
    for(let i=result.length-1;i>=0;i--){const r=result[i];r.y=Math.min(r.y,cursor-r.h);cursor=r.y-gap;}
    return result;
  }
  // Prefer the new card's anchor; among equally good placements, minimize
  // total displacement of existing cards. Existing relative order survives.
  function insert(rows,row,target,height,gap) {
    let best=null,bestCost=null;
    for(let i=0;i<=rows.length;i++){
      const candidate=move([...rows.slice(0,i),{...row,y:target},...rows.slice(i)],i,target,height,gap);
      const distance=Math.abs(candidate[i].y-target);
      const displacement=candidate.reduce((s,r,j)=>s+(j===i?0:Math.abs(r.y-rows[j<i?j:j-1].y)),0);
      if(!best || distance<bestCost[0]-0.001 ||
          (Math.abs(distance-bestCost[0])<0.001 && displacement<bestCost[1]-0.001)){
        best=candidate;bestCost=[distance,displacement];
      }
    }
    return best;
  }
  const pack=(rows,height,gap)=>rows.length?move(rows,0,rows[0].y,height,gap):[];
  return {move,insert,pack,required};
})();

/* Shared placement for contextual buttons and direct Explorer links.
   Both use the same mathematical heading or paragraph control rail. */
const gentzenControlPlacement=(()=>{
  function addProseSymbol(host,button){
    if(!host || host.closest('.formalderivation,.explorerderivation,.sideillustration,.sidecommentary')) return false;
    let group=host.querySelector(':scope > .gentzen-derivation-prose-controls');
    if(!group){
      group=document.createElement('span');
      group.className='gentzen-derivation-controls gentzen-derivation-prose-controls';
      host.classList.add('gentzen-prose-control-host');
      host.prepend(group);
    }
    group.append(button);
    // Reserve room for multiple contextual controls on the same paragraph.
    host.style.setProperty('--gentzen-prose-controls-width',
      (group.children.length*1.65+Math.max(0,group.children.length-1)*.15+.45)+'rem');
    return true;
  }
  function addTheoremSymbol(theorem,button){
    const marker=theorem?.querySelector(':scope > ul.list > li > p:first-child > .listmarker');
    if(!marker)return null;
    let group=marker.querySelector(':scope > .gentzen-derivation-controls');
    if(!group){
      const text=document.createElement('span');
      text.className='gentzen-derivation-heading-text';
      text.append(...marker.childNodes);
      group=document.createElement('span');
      group.className='gentzen-derivation-controls';
      marker.classList.add('gentzen-derivation-heading');
      marker.append(text,group);
    }
    group.append(button);
    return marker.parentElement;
  }
  return {addProseSymbol,addTheoremSymbol};
})();

function setupGentzenPanels() {
  const main = document.querySelector('main.bodycontainer');
  const shell = main?.parentElement;
  if (!shell || !main) return;
  shell.classList.add('bodyandsidetoc');

  const items = [...main.querySelectorAll(
    '.formalderivation, .sideillustration, .sidecommentary'
  )];
  if (items.length === 0) return;

  // Home demonstrates the actual panel with one opt-in authored derivation.
  // Capture its identity before it is moved out of the manuscript.
  const landingSlot = main.querySelector('.book-landing-demo');
  const landingDemo = landingSlot?.querySelector('.formalderivation');
  const landingExplanation = main.querySelector('.book-landing-panel-explanation');
  if (landingDemo) landingDemo.dataset.landingDemo = 'true';

  // Save the original mathematical context BEFORE moving derivations into the
  // contextual side panel.  Later, the full-window Explorer can retrieve the
  // result's numbered reference and title from proof-rules.json, even when the
  // formalderivation does not carry an explicit --explorer-id.
  const contextIds = /^(?:prop|thm|theorem|th|lem|lemma|cor|corollary|meta|ax|axiom|rule):/;
  const contextAnchors = [...main.querySelectorAll('[id]')]
    .filter(node => contextIds.test(node.id));
  for (const item of items) {
    if (!item.classList.contains('formalderivation')) continue;
    for (let i = contextAnchors.length - 1; i >= 0; i--) {
      const anchor = contextAnchors[i];
      // A label can be on an ancestor, not just on a preceding sibling.
      if (anchor.contains(item) ||
          (anchor.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        item.dataset.peContextId = anchor.id;
        break;
      }
    }
  }

  const panel=document.createElement('aside');
  panel.className='gentzen-panel gentzen-multi-panel';
  panel.id='gentzen-panel';
  panel.setAttribute('aria-label','Contextual derivations, illustrations, and notes');
  panel.setAttribute('aria-hidden','true');
  const workspace=document.createElement('div');
  workspace.className='gentzen-panel-workspace';
  panel.append(workspace);shell.append(panel);

  const buttons=new Map(),anchors=new Map(),records=new Map();
  const controlHosts=new Map();
  const extraButtons=new Map();
  const placementContexts=new Map();
  const links=new Map(items.map(item=>[item,[]]));
  const wide=window.matchMedia('(min-width: 1360px)');
  const gap=16;
  let order=[],latest=[],drag=null,frame=0,height=0;
  let observer=null;
  const isFigure=item=>item.classList.contains('sideillustration');
  const isNote=item=>item.classList.contains('sidecommentary');
  const label=item=>isFigure(item)?'illustration':isNote(item)?'supplementary note':'formal derivation';

  // Lwarp's \hyperlink{side:ID}{...} creates a real HTML anchor.
  // Find its target rather than guessing the exact URL or Lwarp ID prefix.
  for (const link of main.querySelectorAll('a[href*="#"]')) {
    let id;
    try {
      id = decodeURIComponent(new URL(link.getAttribute('href'), document.baseURI).hash.slice(1));
    } catch {
      continue;
    }
    const target = document.getElementById(id);
    const item = target?.closest('.sideillustration, .sidecommentary');
    if (item && links.has(item)) links.get(item).push(link);
  }

  // MathJax bussproofs can reserve asymmetric space inside its SVG.
  // Center the visible ink, including inference labels, not the SVG box.
  // Limit this normalization to the homepage demonstration.
  function centerLandingProof() {
    if (!landingDemo || !records.get(landingDemo)?.open) return;
    const math = landingDemo.querySelector('p > mjx-container');
    const svg = math?.querySelector(':scope > svg');
    if (!math || !svg || !svg.clientWidth) return;
    // Freeze the intrinsic width before altering the outer box. Clear the
    // old offset before measuring; repeated calls are idempotent.
    const originalWidth = svg.getBoundingClientRect().width;
    if (!(originalWidth > 0)) return;
    math.style.setProperty('--landing-proof-svg-width', originalWidth + 'px');
    math.style.setProperty('--landing-proof-ink-offset', '0px');
    const svgRect = svg.getBoundingClientRect();
    const parts = [...svg.querySelectorAll('path, use, rect, line, polyline, polygon, circle, ellipse, text')]
      .filter(el => !el.closest('defs, clipPath, mask, symbol') &&
        getComputedStyle(el).visibility !== 'hidden')
      .map(el => el.getBoundingClientRect())
      .filter(r => r.width > 0 || r.height > 0);
    if (!parts.length) return;
    const left = Math.min(...parts.map(r => r.left));
    const right = Math.max(...parts.map(r => r.right));
    const pad = 5;
    if (!Number.isFinite(left + right) || right <= left) return;
    math.style.setProperty('--landing-proof-ink-width', (right - left + 2 * pad) + 'px');
    math.style.setProperty('--landing-proof-ink-offset', (svgRect.left - left + pad) + 'px');
  }

  function updatePanel(){
    const any=order.length>0;
    panel.classList.toggle('is-open',any);
    panel.setAttribute('aria-hidden',String(!any));
  }
  // Resolve a signed CSS length in the card's font context. Use the browser
  // rather than duplicating rem/em/pt/cm conversion in JavaScript.
  function verticalOffset(r){
    const value=r.item.style.getPropertyValue('--gentzen-vertical-offset').trim();
    if(!value || /^[-+]?0(?:[a-z]+)?$/i.test(value)) return 0;
    if(!/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|pt|cm|mm|in)$/i.test(value)) return 0;
    const probe=document.createElement('span');
    probe.style.cssText='position:absolute;visibility:hidden;pointer-events:none;top:'+value;
    r.item.append(probe);
    const px=parseFloat(getComputedStyle(probe).top);
    probe.remove();
    return Number.isFinite(px)?px:0;
  }
  function naturalPosition(r){
    const anchor=anchors.get(r.item);
    if(!anchor) return 0;
    const context=placementContexts.get(r.item)||{};
    const authored=r.item.style.getPropertyValue('--gentzen-placement').trim()||'auto';
    const mode=['auto','top','proof','center','visual'].includes(authored)?authored:'auto';
    const origin=workspace.getBoundingClientRect().top;
    const cardRect=r.card.getBoundingClientRect();
    const headerInset=r.header.getBoundingClientRect().bottom-cardRect.top;
    const visual=isFigure(r.item)?r.item.querySelector('img, svg'):
      isNote(r.item)?r.item.querySelector('blockquote, p'):r.item.querySelector('p mjx-container');
    const visualInset=(visual||r.header).getBoundingClientRect().top-cardRect.top;
    let y;
    if(mode==='center' || (r.item===landingDemo&&mode==='auto')){
      const target=r.item===landingDemo?anchor:isFigure(r.item)?
        (anchor.closest('p')||anchor):(context.proof||context.theorem||anchor);
      const b=target.getBoundingClientRect();
      y=(b.top+b.bottom)/2-origin-cardRect.height/2;
    }else if(mode==='proof'){
      y=(context.proof||context.theorem||anchor).getBoundingClientRect().top-origin-headerInset;
    }else if(mode==='top'||(mode==='auto'&&r.item.classList.contains('formalderivation')&&(context.theorem||context.proof))){
      y=(context.theorem||context.proof||anchor).getBoundingClientRect().top-origin-headerInset;
    }else if(mode==='auto'&&(r.item.classList.contains('formalderivation')||isFigure(r.item))&&controlHosts.has(r.item)){
      // For ordinary prose align the card's upper delimiter with the
      // paragraph carrying its control. Tall figures should not extend
      // upwards over the preceding discussion merely to center them.
      const host=isFigure(r.item)?anchor:controlHosts.get(r.item);
      y=host.getBoundingClientRect().top-origin-headerInset;
    }else{
      y=anchor.getBoundingClientRect().top-origin-visualInset;
    }
    return Math.max(0,y+verticalOffset(r));
  }
  function measure(){
    return order.map(r=>{
      r.h=Math.max(1,r.card.offsetHeight);
      return {id:r.id,h:r.h,y:r.y};
    });
  }
  function workspaceHeight(rows){
    // If even tightly packed cards cannot fit, extend the document; do not
    // silently close or overlap them. Dragging then respects this boundary.
    height=Math.ceil(Math.max(window.innerHeight-24,main.offsetHeight-18,
      gentzenSidebarLayout.required(rows,gap)));
    workspace.style.height=height+'px';
    return height;
  }
  function apply(rows,markMoved=false,selected=null){
    const byId=new Map(order.map(r=>[r.id,r]));
    order=rows.map(p=>{
      const r=byId.get(p.id);
      if(markMoved && (r===selected||Math.abs(r.y-p.y)>0.1)) r.manual=true;
      r.y=p.y;r.h=p.h;
      r.card.style.setProperty('--gentzen-card-y',p.y+'px');
      return r;
    });
  }
  function layout(){
    frame=0;
    if(document.documentElement.classList.contains('proof-explorer-mode')) return;
    centerLandingProof();
    if(!wide.matches){workspace.style.removeProperty('height');return;}
    if(drag) return;
    // Untouched cards follow their text on reflow, displaced and manually
    // moved cards retain their document-relative positions.
    for(const r of order){
      const natural=naturalPosition(r);
      // Recompute the absolute target, not a delta from a previously
      // clamped position. The latter can leave Home stuck at the page top
      // when its stylesheet or fonts have not finished loading.
      if(!r.manual) r.y=natural;
      r.natural=natural;
    }
    const rows=measure();
    const packed=gentzenSidebarLayout.pack(rows,workspaceHeight(rows),gap);
    // Keep the order and settled collision placements, but don't mark
    // boundary-clamped automatic cards as manually positioned.
    apply(packed);
  }
  function scheduleLayout(){if(!frame) frame=requestAnimationFrame(layout);}
  function setButtonState(button,item,open){
    const name=(open?'Hide ':'Show ')+label(item);
    if(button.matches('.gentzen-derivation-toggle,.gentzen-illustration-toggle')){
      // Keep the visual symbol constant; its accessible name and tooltip
      // communicate the current action.
      button.setAttribute('aria-label',name);
      button.title=isFigure(item)?(open?'Hide Illustration':'Show Illustration'):
        (open?'Hide Formal Derivation':'Show Formal Derivation');
    }else button.textContent=name;
    button.setAttribute('aria-expanded',String(open));
  }
  function updateControls(r,open){
    const item=r.item,button=buttons.get(item);
    if(button) setButtonState(button,item,open);
    for(const extra of extraButtons.get(item)||[]) setButtonState(extra,item,open);
    for(const link of links.get(item)){
      link.classList.toggle('side-panel-link-active',open);
      link.setAttribute('aria-expanded',String(open));
    }
  }
  function closeRecord(r){
    if(!r.open) return;
    if(drag?.record===r) finishDrag();
    r.open=false;r.card.hidden=true;r.item.hidden=true;
    order=order.filter(x=>x!==r);latest=latest.filter(x=>x!==r);
    updateControls(r,false);updatePanel();
    // Closing leaves the remaining positions alone.
    scheduleLayout();
  }
  function openRecord(r,anchor){
    if(anchor) anchors.set(r.item,anchor);
    r.open=true;r.manual=false;
    r.card.hidden=false;r.item.hidden=false;
    if(wide.matches) r.card.classList.add('gentzen-card-entering','gentzen-card-instant');
    order.push(r);latest.push(r);updatePanel();
    centerLandingProof();
    if(wide.matches){
      r.h=Math.max(1,r.card.offsetHeight);r.natural=naturalPosition(r);r.y=r.natural;
      const rows=measure(),existing=rows.filter(x=>x.id!==r.id);
      const result=gentzenSidebarLayout.insert(existing,{id:r.id,h:r.h,y:r.y},r.y,workspaceHeight(rows),gap);
      apply(result,true);r.manual=false;
      // Commit the starting position before revealing the new card.
      void r.card.offsetWidth;
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        r.card.classList.remove('gentzen-card-instant','gentzen-card-entering');
      }));
    }else{r.natural=0;r.y=0;}
    updateControls(r,true);scheduleLayout();
  }
  function toggleItem(item,anchor){
    const r=records.get(item);
    if(r){if(r.open) closeRecord(r);else openRecord(r,anchor);}
  }
  function moveRecord(r,target){
    if(!r.open||!wide.matches) return;
    const rows=measure();
    apply(gentzenSidebarLayout.move(rows,order.indexOf(r),target,workspaceHeight(rows),gap),true,r);
  }
  function finishDrag(){
    if(!drag) return;
    const {record,pointerId,header}=drag;drag=null;
    if(header.hasPointerCapture(pointerId)) header.releasePointerCapture(pointerId);
    panel.classList.remove('gentzen-is-dragging');
    record.card.classList.remove('gentzen-card-dragged');scheduleLayout();
  }
  function dragTo(clientY){
    if(!drag) return;
    drag.clientY=clientY;
    moveRecord(drag.record,clientY-workspace.getBoundingClientRect().top-drag.grab);
  }
  function createRecord(item){
    const card=document.createElement('div');
    card.className='gentzen-panel-card gentzen-context-card';card.hidden=true;
    const id=items.indexOf(item)+1;card.id='gentzen-context-'+id;
    const header=document.createElement('div');header.className='gentzen-panel-header';
    const title=document.createElement('strong');
    title.textContent=label(item).replace(/^./,letter=>letter.toUpperCase());
    const grip=document.createElement('button');grip.type='button';grip.className='gentzen-card-grip';
    grip.setAttribute('aria-label','Move '+label(item));
    grip.title='Drag vertically; arrow keys to move; Home to reset';
    grip.textContent='⋮⋮';title.prepend(grip);
    const close=document.createElement('button');close.type='button';close.className='gentzen-close';close.textContent='Close';
    header.append(title,close);
    const content=document.createElement('div');content.className='gentzen-panel-content';
    content.append(item);card.append(header,content);workspace.append(card);item.hidden=true;
    const r={id,item,card,header,content,grip,open:false,y:0,h:0,natural:NaN,manual:false};
    records.set(item,r);
    buttons.get(item)?.setAttribute('aria-controls',card.id);
    for(const extra of extraButtons.get(item)||[]) extra.setAttribute('aria-controls',card.id);
    for(const link of links.get(item)) link.setAttribute('aria-controls',card.id);
    close.addEventListener('click',()=>closeRecord(r));
    header.addEventListener('pointerdown',e=>{
      if(!wide.matches||!r.open||e.button!==0||!e.isPrimary||
          (e.target.closest('a,button')&&!e.target.closest('.gentzen-card-grip'))) return;
      e.preventDefault();if(drag) finishDrag();
      // Freeze any in-flight positions before taking over the pointer.
      const base=workspace.getBoundingClientRect().top;
      const positions=order.map(row=>row.card.getBoundingClientRect().top-base);
      panel.classList.add('gentzen-is-dragging');
      for(let i=0;i<order.length;i++){
        order[i].y=positions[i];
        order[i].card.style.setProperty('--gentzen-card-y',positions[i]+'px');
      }
      r.card.classList.add('gentzen-card-dragged');
      const grab=e.clientY-r.card.getBoundingClientRect().top;
      drag={record:r,header,pointerId:e.pointerId,grab,clientY:e.clientY};
      header.setPointerCapture(e.pointerId);
    });
    header.addEventListener('pointermove',e=>{if(drag?.pointerId===e.pointerId) dragTo(e.clientY);});
    for(const type of ['pointerup','pointercancel','lostpointercapture']){
      header.addEventListener(type,e=>{if(drag?.pointerId===e.pointerId) finishDrag();});
    }
    grip.addEventListener('keydown',e=>{
      if(!wide.matches||!r.open) return;
      const step=e.shiftKey?96:24;
      const target={ArrowUp:r.y-step,ArrowDown:r.y+step,PageUp:r.y-window.innerHeight,
        PageDown:r.y+window.innerHeight,Home:naturalPosition(r),End:height}[e.key];
      if(target===undefined) return;
      e.preventDefault();moveRecord(r,target);
      if(e.key==='Home') r.manual=false;
    });
  }

  // Capture contexts from the original manuscript before any derivation
  // is moved. In particular a rule may be followed by explanatory prose
  // before its sidebar justification.
  const theoremSelector='[class*="amsthmbody"]';
  const skipEmpty=node=>!node.textContent.trim() &&
    !node.querySelector('img, svg, mjx-container, button') &&
    !node.matches('h1,h2,h3,h4,h5,h6, .amsthmproof, '+theoremSelector);
  function precedingTheorem(node){
    let previous=node.previousElementSibling;
    while(previous && skipEmpty(previous)) previous=previous.previousElementSibling;
    return previous?.matches(theoremSelector)?previous:null;
  }
  // Scan backwards through ordinary prose within the same paragraph
  // section. A heading, numbered paragraph boundary, previous sidebar
  // derivation or other substantive block ends this association.
  // Compute this map before relocating any of the authored elements.
  const ruleAfterProse=new Map();
  for(const item of items){
    if(!item.classList.contains('formalderivation')) continue;
    let previous=item.previousElementSibling;
    while(previous){
      if(previous.matches(theoremSelector)){
        const id=previous.querySelector('[id^="rule:"]');
        if(id && id.id===item.dataset.peContextId) ruleAfterProse.set(item,previous);
        break;
      }
      if(previous.matches('.formalderivation,.explorerderivation,.amsthmproof,h1,h2,h3,h4,h5,h6') ||
        previous.querySelector('.nbg-section-start,.formalderivation,.explorerderivation')) break;
      if(!previous.matches('p') && !skipEmpty(previous)) break;
      previous=previous.previousElementSibling;
    }
  }
  // Capture prose fallback locations before moving the original blocks.
  const proseBefore=new Map();
  for(const item of items){
    let previous=item.previousElementSibling;
    while(previous && skipEmpty(previous)) previous=previous.previousElementSibling;
    if(previous?.matches('p')) proseBefore.set(item,previous);
  }

  function addDerivationSymbol(item,button,proof){
    const context=placementContexts.get(item)||{};
    const theorem=context.theorem;
    // On Home attach the control to the title, not to running prose.
    if(item===landingDemo){
      const heading=main.querySelector('.book-landing-heading > p');
      if(heading){
        const group=document.createElement('span');
        group.className='gentzen-derivation-controls book-landing-heading-control';
        group.append(button);heading.append(group);
        controlHosts.set(item,heading);
        return heading;
      }
    }
    const markerHost=gentzenControlPlacement.addTheoremSymbol(theorem,button);
    const host=markerHost || proof?.querySelector('p') || proseBefore.get(item);
    if(!markerHost&&!gentzenControlPlacement.addProseSymbol(host,button)) return null;
    controlHosts.set(item,theorem||host);
    return theorem||host;
  }

  function makeContextSymbol(button,figure=false){
    button.classList.add(figure?'gentzen-illustration-toggle':'gentzen-derivation-toggle');
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 20');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false');
    const strokes=document.createElementNS(ns,'path');
    // Two premises, an inference bar, then the conclusion.
    // The picture outline uses the same stroke weight and optical size.
    strokes.setAttribute('d',figure
      ? 'M3 3H21V17H3Z M4 14L9 9L13 13L16 10L20 14 M15 6H17'
      : 'M3 5H9 M15 5H21 M2 10H22 M8 15H16');
    strokes.setAttribute('fill','none');
    strokes.setAttribute('stroke','currentColor');
    strokes.setAttribute('stroke-width','1.45');
    strokes.setAttribute('stroke-linecap','round');
    svg.append(strokes);button.append(svg);
  }

  for (const item of items) {
    const derivation = item.classList.contains('formalderivation');
    let anchor = null;
    let proof = null;

       if (derivation) {
      // Associate a derivation with a preceding proof only
      // when no substantive content separates the two.
      proof = item.previousElementSibling;
      let checked = 0;
      while (proof && !proof.matches('.amsthmproof') && checked++ < 6) {
        if (
          proof.matches('h1, h2, h3, h4, h5, h6') ||
          proof.textContent.trim() !== '' ||
          proof.querySelector('img, svg, mjx-container, button')
        ) break;
        proof = proof.previousElementSibling;
      }
      if (!proof?.matches('.amsthmproof')) proof = null;
      const theorem=item.closest(theoremSelector) ||
        (proof?precedingTheorem(proof):precedingTheorem(item)) || ruleAfterProse.get(item);
      placementContexts.set(item,{theorem,proof});
    } else {
      const previous = item.previousElementSibling;
      if (previous?.matches('p')) anchor = previous;
    }

    const itemLinks = links.get(item);
    if(isFigure(item)){
      // The authored links identify the image and its prose anchors. On
      // the web, render their words normally and put one image control in
      // each referring paragraph (including genuine figure references).
      const hosts=[];
      for(const link of itemLinks){
        const host=link.closest('p')||proseBefore.get(item);
        if(host&&!hosts.includes(host)) hosts.push(host);
        const plain=document.createElement('span');
        plain.className='gentzen-illustration-reference';
        plain.append(...link.childNodes);
        link.replaceWith(plain);
      }
      links.set(item,[]);
      if(!hosts.length&&proseBefore.has(item)) hosts.push(proseBefore.get(item));
      const controls=[];
      for(const host of hosts){
        const button=document.createElement('button');
        button.type='button';
        makeContextSymbol(button,true);
        setButtonState(button,item,false);
        if(!gentzenControlPlacement.addProseSymbol(host,button)) continue;
        controls.push({button,host});
      }
      if(!controls.length){
        const trigger=document.createElement('div');
        trigger.className='derivation-trigger gentzen-symbol-fallback';
        const button=document.createElement('button');
        button.type='button';
        makeContextSymbol(button,true);
        setButtonState(button,item,false);
        trigger.append(button);item.before(trigger);
        controls.push({button,host:trigger});
      }
      anchor=controls[0].host;
      controlHosts.set(item,anchor);
      buttons.set(item,controls[0].button);
      extraButtons.set(item,controls.slice(1).map(c=>c.button));
      for(const {button,host} of controls)
        button.addEventListener('click',()=>toggleItem(item,host));
    }else if (!derivation && itemLinks.length) {
      // Inline references take the place of the illustration/note button.
      anchor = itemLinks[0];
      for (const link of itemLinks) {
        link.classList.add('side-panel-link');
        link.setAttribute('aria-controls', panel.id);
        link.setAttribute('aria-expanded', 'false');
        link.addEventListener('click', event => {
          if (event.defaultPrevented || event.button !== 0 ||
              event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          toggleItem(item, link);
        });
      }
    } else {
      // Derivations use a small symbol in the associated heading or prose.
      // Other contextual content retains its existing button/link treatment.
      const button=document.createElement('button');
      button.type='button';
      button.setAttribute('aria-controls',panel.id);
      if(derivation) makeContextSymbol(button);
      setButtonState(button,item,false);
      const host=derivation?addDerivationSymbol(item,button,proof):null;
      if(!host){
        // Rare fallback when there is no suitable paragraph or heading.
        const trigger=document.createElement('div');
        trigger.className='derivation-trigger';
        if(derivation) trigger.classList.add('gentzen-symbol-fallback');
        trigger.append(button);
        (derivation?(proof||item):item).before(trigger);
        if(derivation) controlHosts.set(item,trigger);
        anchor ||= proof||placementContexts.get(item)?.theorem||trigger;
      }else anchor ||= proof||placementContexts.get(item)?.theorem||host;
      buttons.set(item,button);
      button.addEventListener('click',()=>toggleItem(item,anchors.get(item)));
    }

    if (item === landingDemo && landingExplanation) anchor = landingExplanation;
    anchors.set(item, anchor || item);
    createRecord(item);

    if (isFigure(item)) {
      for (const img of item.querySelectorAll('img')) {
        img.addEventListener('load', scheduleLayout);
      }
    }
  }

  // Automatically open illustrations only where a real side column
  // exists. On smaller screens the drawer would obscure the manuscript.
  // Remember initial openings so resizing cannot reopen a dismissed card.
  let figuresInitialized=false;
  function openDefaultFigures(){
    if(!wide.matches||figuresInitialized||
      new URLSearchParams(location.search).has('proof-explorer')) return;
    figuresInitialized=true;
    for(const item of items){
      if(isFigure(item)&&!records.get(item).open) openRecord(records.get(item),anchors.get(item));
    }
  }
  function placePanel(){
    if(drag) finishDrag();
    if(landingDemo){
      const host=wide.matches?shell:landingSlot;
      if(panel.parentElement!==host) host.append(panel);
    }
    if(wide.matches){
      for(const r of order){
        if(!r.manual){r.natural=naturalPosition(r);r.y=r.natural;}
      }
      order.sort((a,b)=>a.y-b.y||a.id-b.id);
    }
    openDefaultFigures();
    scheduleLayout();
  }
  wide.addEventListener('change',placePanel);
  placePanel();
  if(landingDemo) toggleItem(landingDemo,anchors.get(landingDemo));
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||document.documentElement.classList.contains('proof-explorer-mode')) return;
    if(drag){finishDrag();return;}
    const r=latest[latest.length-1];if(r) closeRecord(r);
  });
  window.addEventListener('scroll',()=>{if(drag) dragTo(drag.clientY);},{passive:true});
  window.addEventListener('resize',scheduleLayout);
  window.addEventListener('load',scheduleLayout,{once:true});
  // Home's CSS is loaded dynamically by the navigation module; its
  // arrival can change the origin even if the main box size is unchanged.
  document.addEventListener('book-landing-layout-ready',scheduleLayout);
  document.fonts?.ready.then(scheduleLayout);
  if('ResizeObserver' in window){
    observer=new ResizeObserver(scheduleLayout);observer.observe(main);
    for(const r of records.values()) observer.observe(r.card);
  }
}
document.addEventListener('DOMContentLoaded',()=>{
  const promise=window.MathJax?.startup?.promise;
  if(promise&&typeof promise.then==='function') promise.then(setupGentzenPanels,setupGentzenPanels);
  else setupGentzenPanels();
});

/* Home-page layout. Move the actual Lwarp TOC into the standard navigation
   container before the existing theme and collapsible-TOC handlers run. */
(() => {
  const scriptURL = document.currentScript?.src;
  function setupLandingPage() {
    const main = document.querySelector('main.bodycontainer');
    const shell = main?.parentElement;
    if (!shell || !main.querySelector('.book-landing-intro')) return;
    const source = main.querySelector('nav.toc');
    if (!source || !source.querySelector('a[href]')) return;
    // Do not change the manuscript if the expected Lwarp layout is absent.
    if (shell.querySelector(':scope > .sidetoccontainer')) return;

    const sidebar = document.createElement('div');
    sidebar.className = 'sidetoccontainer';
    const heading = document.createElement('div');
    heading.className = 'sidetoctitle';
    const label = document.createElement('span');
    label.textContent = 'Contents';
    heading.append(label);
    const contents = document.createElement('div');
    contents.className = 'sidetoccontents';
    contents.id = 'book-landing-contents';
    const mobile = document.createElement('button');
    mobile.type = 'button';
    mobile.className = 'book-landing-mobile-toggle';
    mobile.setAttribute('aria-controls', contents.id);
    heading.append(mobile);

    // Lwarp puts an anchor between its Contents heading and the actual nav.
    let previous = source.previousElementSibling;
    while (previous?.matches('a:not([href])')) {
      previous = previous.previousElementSibling;
    }
    if (previous?.matches('h1,h2,h3,h4,h5,h6') &&
        previous.textContent.trim() === 'Contents') {
      if (previous.id) heading.id = previous.id;
      previous.remove();
    }
    // Move rather than reconstruct the TOC, preserving every generated link,
    // number, hierarchy class and destination.
    contents.append(...source.childNodes);
    source.classList.remove('toc');
    source.classList.add('sidetoc');
    source.setAttribute('aria-label', 'Table of contents');
    source.append(heading, contents);
    sidebar.append(source);
    main.before(sidebar);
    shell.classList.remove('bodywithoutsidetoc');
    shell.classList.add('bodyandsidetoc', 'book-landing-layout');
    document.documentElement.classList.add('book-landing');

    // Use the publisher's existing version query on the new stylesheet too.
    const base = new URL(scriptURL || 'assets/gentzen.js', document.baseURI);
    const cssURL = new URL('landing.css', base);
    cssURL.search = base.search;
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = cssURL.href;
    css.addEventListener('load',()=>{
      document.dispatchEvent(new Event('book-landing-layout-ready'));
    },{once:true});
    document.head.append(css);

    const narrow = window.matchMedia('(max-width: 800px)');
    let mobileOpen = false;
    function updateDisclosure() {
      const expanded = !narrow.matches || mobileOpen;
      shell.classList.toggle('book-landing-mobile-closed', !expanded);
      mobile.textContent = expanded ? '▾' : '▸';
      mobile.setAttribute('aria-expanded', String(expanded));
      mobile.setAttribute('aria-label', expanded ? 'Hide contents' : 'Show contents');
    }
    mobile.addEventListener('click', () => {
      mobileOpen = !mobileOpen;
      updateDisclosure();
    });
    narrow.addEventListener('change', updateDisclosure);
    updateDisclosure();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupLandingPage, {once: true});
  } else {
    setupLandingPage();
  }
})();

/* Place the existing theme toggle INSIDE the actual Contents header.
   Lwarp can wrap the heading in intermediate divs, so do not require it
   to be a direct child of the sidebar container. This code does not
   recreate the button; its original theme handler and persistence remain. */
(() => {
  function placeThemeToggle() {
    const heading = document.querySelector('.sidetoccontainer .sidetoctitle')
      || document.querySelector('.sidetoctitle');
    const button = document.querySelector('.book-theme-toggle');
    if (!heading || !button) return false;
    if (button.parentElement !== heading) heading.appendChild(button);
    // Register the accessibility updater once, regardless of how often
    // other site scripts reconstruct their DOM.
    if (!button.dataset.contentsThemeReady) {
      button.dataset.contentsThemeReady = 'true';
      const update = () => {
        const dark = document.documentElement.dataset.bookTheme === 'dark';
        const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
        button.setAttribute('aria-label', label);
        button.setAttribute('title', label);
        button.setAttribute('aria-pressed', String(dark));
      };
      update();
      const themeObserver = new MutationObserver(update);
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-book-theme']
      });
    }
    return true;
  }
  function initialize() {
    if (placeThemeToggle()) return;
    // The separate theme script may create the button only after our own
    // DOMContentLoaded listener. Observe until the required elements exist;
    // don't give up after an arbitrary timeout.
    const observer = new MutationObserver(() => {
      if (placeThemeToggle()) observer.disconnect();
    });
    observer.observe(document.documentElement, {childList: true, subtree: true});
    window.addEventListener('load', placeThemeToggle, {once: true});
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, {once: true});
  } else {
    initialize();
  }
})();

/* Collapsible Lwarp table of contents. Home expands the mathematical outline. */
document.addEventListener('DOMContentLoaded', () => {
  const nav = document.querySelector('nav.sidetoc');
  if (!nav) return;

  // Front matter is navigation, not part of the mathematical hierarchy.
  // Keep the original About destination and place it after the outline.
  const contents=nav.querySelector('.sidetoccontents') || nav;
  const about=[...contents.querySelectorAll('a[href]')].find(link =>
    link.textContent.trim()==='About' && /\/About\.html$/i.test(new URL(link.href).pathname));
  if(about){
    const row=about.closest('p');
    if(row){
      row.classList.add('gentzen-toc-about');
      contents.append(row);
      if(new URL(about.href).pathname===location.pathname)
        about.setAttribute('aria-current','page');
    }
  }
  // Lwarp's homepage TOC omits its own Home link. Use the same
  // navigation structure on every page, without duplicating existing links.
  if(!contents.querySelector('a.linkhome')){
    const row=document.createElement('p');
    const home=document.createElement('a');
    home.className='linkhome';
    home.href='index.html';
    home.textContent='Home';
    if(document.documentElement.classList.contains('book-landing'))
      home.setAttribute('aria-current','page');
    row.append(home);
    contents.prepend(row);
  }

  const levels = [
    'tocpart', 'tocchapter', 'tocsection',
    'tocsubsection', 'tocsubsubsection',
    'tocparagraph', 'tocsubparagraph'
  ];
  const entries = [...nav.querySelectorAll('a')]
    .map(link => ({
      link,
      row: link.closest('p'),
      level: levels.findIndex(name =>
        link.classList.contains(name))
    }))
    .filter(entry => entry.row && entry.level >= 0);

  const stack = [];

  for (const entry of entries) {
    while (
      stack.length &&
      stack[stack.length - 1].level >= entry.level
    ) {
      stack.pop();
    }
    entry.parents = [...stack];
    stack.push(entry);
  }
  const onThisPage = entry =>
    new URL(entry.link.href).pathname === location.pathname;

  function refresh() {
    for (const entry of entries) {
      entry.row.hidden =
        entry.parents.some(parent => !parent.expanded);

      if (entry.toggle) {
        entry.toggle.textContent =
          entry.expanded ? '▾' : '▸';
        entry.toggle.setAttribute(
          'aria-expanded', String(entry.expanded));
      }
    }
  }
  for (const entry of entries) {
    const children = entries.filter(other =>
      other.parents.includes(entry));

    entry.row.classList.add('gentzen-toc-entry');
    entry.row.style.setProperty(
      '--toc-level', Math.max(0, entry.level - 2));

    // On Home, expand the mathematical outline, but keep the Technical
    // Appendix and its descendants collapsed. Reading pages retain their
    // current-branch behaviour.
    const isAppendix = item => /\/Technical-Appendix\.html$/i.test(
      new URL(item.link.href).pathname);
    const onHome = document.documentElement.classList.contains('book-landing');
    entry.expanded = onHome
      ? ![...entry.parents, entry].some(isAppendix)
      : (onThisPage(entry) || children.some(onThisPage));

    const control = document.createElement(
      children.length ? 'button' : 'span'
    );
    control.className = children.length
      ? 'gentzen-toc-toggle'
      : 'gentzen-toc-placeholder';

    if (children.length) {
      control.type = 'button';
      control.setAttribute(
        'aria-label',
        `Toggle ${entry.link.textContent.trim()}`
      );
      control.addEventListener('click', () => {
        entry.expanded = !entry.expanded;
        refresh();
      });
      entry.toggle = control;
    } else {
      control.setAttribute('aria-hidden', 'true');
    }
    entry.link.before(control);
  }

  refresh();
});



/* Move Lwarp's page navigation beneath the manuscript. */
document.addEventListener('DOMContentLoaded', () => {
  const main = document.querySelector('main.bodycontainer');

  const pager = document.querySelector(
    'footer .book-pagination, footer .book-page-navigation'
  );

  if (!main || !pager) return;

  // Use the class expected by our existing CSS.
  pager.classList.add('book-pagination');
  // Remember the original footer before moving the navigation.
  const footer = pager.closest('footer');

  // Move the links into the middle reading column.
  main.appendChild(pager);

  // Identify the Next button for right alignment.
  for (const link of pager.querySelectorAll('a')) {
    if (link.textContent.trim().toLowerCase().startsWith('next')) {
      link.classList.add('book-pagination-next');
      // About is supplementary front matter, not the beginning of the
      // mathematical exposition. Only the homepage gets this label.
      if(main.querySelector('.book-landing-intro')){
        const start=document.querySelector('nav.sidetoc a.tocsection[href^="Foundations-NBG.html"]');
        if(start){
          link.href=new URL(start.href).pathname;
          link.textContent='Begin Reading';
        }
      }
    }
  }
  // Remove Lwarp's now-empty full-width footer.
  if (footer && !footer.textContent.trim()) {
    footer.remove();
  }
});



/* Inline mathematics is an atomic SVG box. Browsers may break at its
   edges, even between a formula and immediately adjoining punctuation.
   Group only the attached characters, not the surrounding prose. */
(() => {
  const selector='mjx-container:not([display="true"])';
  const unitClass='book-inline-math-unit';
  const prose='main.bodycontainer,#gentzen-panel,.gentzen-panel,.pe-commentary-body,.pe-dependency-panel,nav.sidetoc';
  const excluded='.pe-tree,.proof-explorer-stage,.explorerderivation,pre,code,script,style';
  // In addition to brackets/quotes, preserve lexical prefixes/suffixes
  // such as CB in CB∈-I, -E, -I*, and ordinal endings. Never eat spaces.
  const before=/(?:[\p{L}\p{N}]+[-‐‑]?)?[\p{Ps}\p{Pi}"']*$/u;
  const after=/^(?:[\p{L}\p{N}]+|[-‐‑][\p{L}\p{N}]+(?:[-‐‑][\p{L}\p{N}]+)*\*?)?[\p{Pe}\p{Pf}.,;:!?…"'’]*/u;
  function textSibling(node,direction){
    let sibling=node[direction];
    while(sibling?.nodeType===Node.TEXT_NODE&&!sibling.data.length)
      sibling=sibling[direction];
    return sibling?.nodeType===Node.TEXT_NODE?sibling:null;
  }
  function glueInlineMath(root=document){
    const maths=[...root.querySelectorAll(selector)];
    for(const math of maths){
      if(!math.closest(prose)||math.closest(excluded)||math.closest('.'+unitClass)||
         (math.closest('.formalderivation')&&!math.closest('.derivationnote')))continue;
      let atom=math;
      // Preserve whole inline links/emphasis spans when they contain only
      // the formula. Do not split formatting, links or MathJax internals.
      while(atom.parentElement?.matches('a,span,em,strong,i,b,small')&&
        [...atom.parentElement.childNodes].every(n=>n===atom||
          (n.nodeType===Node.TEXT_NODE&&!n.data.length))&&
        getComputedStyle(atom.parentElement).display==='inline'){
        atom=atom.parentElement;
      }
      const left=textSibling(atom,'previousSibling');
      const right=textSibling(atom,'nextSibling');
      const prefix=left?.data.match(before)?.[0]||'';
      const suffix=right?.data.match(after)?.[0]||'';
      if(!prefix&&!suffix)continue;
      const unit=document.createElement('span');
      unit.className=unitClass;
      atom.before(unit);
      if(prefix){
        const attached=left.splitText(left.length-prefix.length);
        unit.append(attached);
      }
      unit.append(atom);
      if(suffix){
        right.splitText(suffix.length);
        unit.append(right);
      }
    }
  }
  // Existing manuscript and authored commentary are processed once after
  // MathJax startup. Runtime-generated dependency prose explicitly requests
  // the same pass when ready; no document-wide mutation observer is needed.
  document.addEventListener('stch:inline-math-ready',event=>{
    if(event.target instanceof Element)glueInlineMath(event.target);
  });

  function reveal() {
    try{glueInlineMath();}
    catch(error){console.warn('Inline math typography:',error);}
    document.documentElement.classList.add('book-math-ready');
  }

  function waitForMathJax() {
    const promise = window.MathJax?.startup?.promise;

    if (promise && typeof promise.then === 'function') {
      promise.then(reveal, reveal);
    } else {
      reveal();
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      waitForMathJax,
      { once: true }
    );
  } else {
    waitForMathJax();
  }
})();

/* Proof Explorer, phase 1: separate full-window, zoomable viewer.
   Append this block to assets/gentzen.js; no LaTeX or workflow changes. */
(() => {
  const PARAM = 'proof-explorer';

  const style = document.createElement('style');
  style.textContent = `
    .proof-explorer-launch {
      margin-right: .65rem; font: inherit; font-size: .82rem;
      text-decoration: none; color: inherit !important;
      border: 1px solid #a9a198; border-radius: .25rem;
      padding: .35rem .65rem;
    }
    .proof-explorer-launch:hover { background: #eeeae3; }
    html[data-book-theme="dark"] .proof-explorer-launch:hover { background: #343942; }
    .proof-explorer-overlay {
      position: fixed; inset: 0; z-index: 100000;
      display: flex; flex-direction: column;
      background: #f7f5f0; color: #202126;
      font-family: Georgia, 'Times New Roman', serif;
    }
    html[data-book-theme="dark"] .proof-explorer-overlay {
      background: #1c2026; color: #e8e9ed;
    }
    .proof-explorer-toolbar {
      display: flex; align-items: center; flex-wrap: wrap;
      gap: .6rem; padding: .75rem 1.25rem;
      border-bottom: 1px solid #c7c3bd;
      background: inherit;
    }
    html[data-book-theme="dark"] .proof-explorer-toolbar { border-color: #444b56; }
    .proof-explorer-title { font-size: 1.08rem; margin-right: auto; }
    .proof-explorer-toolbar button,
    .proof-explorer-toolbar a {
      font: inherit; font-size: .9rem; color: inherit !important;
      background: transparent; border: 1px solid #999;
      border-radius: .3rem; padding: .35rem .65rem;
      cursor: pointer; text-decoration: none;
    }
    .proof-explorer-toolbar button:hover,
    .proof-explorer-toolbar a:hover { background: #8882; }
    .proof-explorer-viewport {
      position: relative; flex: 1; min-height: 0;
      overflow: hidden; cursor: grab; touch-action: none;
    }
    .proof-explorer-viewport.dragging { cursor: grabbing; }
    .proof-explorer-stage {
      position: absolute; top: 0; left: 0;
      width: max-content; height: max-content;
      padding: 3rem; box-sizing: border-box;
      transform-origin: 0 0;
    }
    .proof-explorer-stage .formalderivation {
      display: block !important; width: max-content;
      max-width: none !important; overflow: visible !important;
    }
    .proof-explorer-stage .formalderivation > p {
      text-align: center !important; width: max-content;
      max-width: none; margin: 0;
    }
    .proof-explorer-stage mjx-container { color: inherit; }
    .proof-explorer-stage mjx-container svg a { color: inherit !important; }
    /* Every premise reserves its complete recursive width, including rule labels.
       Inference labels are in normal flow and cannot overlap neighboring branches. */
    .proof-explorer-stage .pe-tree, .proof-explorer-stage .pe-node {
      display: inline-flex; flex-direction: column; align-items: center;
      width: max-content; max-width: none; flex: 0 0 auto; white-space: nowrap;
    }
    .proof-explorer-stage .pe-tree { padding: 1rem; font-size: 1.1rem; }
    .proof-explorer-stage .pe-premises {
      display: flex; align-items: flex-end; justify-content: center;
      gap: 1.75em; width: max-content;
    }
    .proof-explorer-stage .pe-step {
      display: flex; flex-direction: column; align-items: center;
      width: 100%; min-width: max-content;
    }
    .proof-explorer-stage .pe-rule-row {
      display: flex; position: relative; align-items: center; gap: .3em;
      width: 100%; min-height: .35em;
    }
    /* The flex spacer reserves the original layout width; only its painted
       segment is trimmed. No premise, conclusion, or subtree is reflowed. */
    .proof-explorer-stage .pe-bar {
      height: 0; min-width: 1.25em; flex: 1 1 auto;
    }
    /* Inference rules are drawn in a viewport-level SVG, NOT as CSS borders
       inside the transformed proof stage. This prevents subpixel rasterization
       from making arbitrary rules disappear while zooming or panning. */
    .proof-explorer-viewport > .pe-inference-lines {
      position: absolute; inset: 0; width: 100%; height: 100%;
      pointer-events: none; overflow: hidden; z-index: 1;
    }
    .proof-explorer-viewport > .pe-inference-lines path {
      fill: none; stroke: currentColor; stroke-opacity: .62;
      stroke-linecap: butt; shape-rendering: crispEdges;
    }
    .proof-explorer-stage .pe-label {
      display: inline-flex; flex: 0 0 auto; min-height: 1em;
      align-items: center; line-height: 1;
      font-size: .70em; /* match the manuscript's scriptsize labels */
    }
    .proof-explorer-stage .pe-label a {
      color: inherit; text-decoration: none; cursor: pointer;
    }
    .proof-explorer-stage .pe-label a[href^='#proof-expand-'] { cursor: zoom-in; }
    .proof-explorer-stage .pe-label a:hover { opacity: .72; }
    .proof-explorer-stage .pe-conclusion {
      display: flex; justify-content: center; align-items: center;
      min-width: max-content; min-height: 1.1em;
    }
    .proof-explorer-stage .pe-leaf > .pe-conclusion:empty {
      min-width: 0; min-height: 0;
    }
    .proof-explorer-stage .pe-tree mjx-container {
      display: inline-block !important; margin: 0 !important;
      overflow: visible !important;
    }
    .proof-explorer-stage .pe-tree mjx-container svg { overflow: visible; }
    /* Explorer actions are grouped by purpose; status and provenance are quiet. */
    /* Until the registry-dependent controls initialize, keep the original
       viewer's zoom/return controls in a readable horizontal toolbar. */
    .proof-explorer-toolbar { display: flex; flex-direction: row; align-items: center;
      flex-wrap: wrap; gap: .5rem; padding: .5rem 1rem; }
    .proof-explorer-toolbar:has(> .pe-toolbar-head) {
      flex-direction: column; align-items: stretch; flex-wrap: nowrap; gap: .4rem;
    }
    .pe-explorer-warning { font-size: .85rem; opacity: .85; flex: 1 1 100%;
      padding: .25rem 0; }
    .pe-toolbar-head, .pe-toolbar-actions, .pe-toolbar-status {
      display: flex; gap: .7rem; align-items: center; flex-wrap: wrap;
    }
    .pe-toolbar-head { justify-content: space-between; }
    .pe-toolbar-title-block { display: flex; flex-direction: column; gap: .1rem;
      min-width: 0; flex: 1 1 auto; }
    .pe-toolbar-mainline { display: flex; align-items: baseline; flex-wrap: wrap;
      gap: .4rem; }
    .pe-toolbar-mainline .proof-explorer-title { margin-right: 0; }
    .pe-current-result { font-size: .98rem; font-weight: 600; line-height: 1.3;
      overflow-wrap: anywhere; }
    .pe-toolbar-actions { display: grid; grid-template-columns: minmax(0,1fr) auto minmax(0,1fr);
      gap: .7rem; }
    .pe-toolbar-action-group { display: inline-flex; gap: .35rem; align-items: center; flex-wrap: wrap; }
    .pe-toolbar-expansion-group { justify-self: start; }
    .pe-toolbar-navigation-group { justify-self: center; }
    .pe-toolbar-dependency-group { justify-self: end; justify-content: flex-end; }
    @media (max-width: 900px) {
      .pe-toolbar-actions { display: flex; justify-content: space-between; }
    }
    .pe-toolbar-status { min-height: 1.1em; font-size: .85rem; opacity: .75; }
    .pe-toolbar-status .proof-explorer-expansion-note,
    .pe-toolbar-status .proof-explorer-provenance { font-size: inherit; margin: 0; }
    .pe-workspace { display: flex; flex: 1 1 auto; min-height: 0; }
    .pe-workspace > .proof-explorer-viewport { flex: 1 1 auto; min-width: 0; }
    .pe-dependency-panel { box-sizing: border-box; width: 325px; min-width: 250px;
      max-width: min(40vw, 430px); overflow-y: auto; padding: 1rem;
      border-left: 1px solid #a9a198; background: inherit; font: inherit; }
    .pe-dependency-panel[hidden] { display: none !important; }
    html[data-book-theme="dark"] .pe-dependency-panel { border-color: #444b56; }
    .pe-dependency-panel h2 { font-size: 1rem; margin: 0 0 .6rem; }
    .pe-dependency-tabs { display: flex; gap: .4rem; margin-bottom: .7rem; }
    .pe-dependency-tabs button { flex: 1; font: inherit; padding: .3rem .5rem;
      border: 1px solid #888; background: transparent; color: inherit; border-radius: .3rem; cursor: pointer; }
    .pe-dependency-tabs button[aria-selected="true"] { background: #8883; font-weight: bold; }
    .pe-dependency-list { margin: 0; padding: 0; list-style: none; }
    .pe-dependency-list li { margin: .3rem 0; padding: .3rem 0; }
    .pe-dependency-list a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
    .pe-dependency-category { font-size: .72rem; text-transform: uppercase;
      letter-spacing: .055em; opacity: .65; display: block; margin-bottom: .12rem; }
    .pe-dependency-note { font-size: .8rem; opacity: .75; margin: .8rem 0; line-height: var(--book-note-leading); }
    .pe-dependency-empty { font-size: .9rem; opacity: .8; }
    /* An axiom-first summary above a navigable result-dependency hierarchy. */
    .pe-dependency-heading { display: flex; gap: .45rem; align-items: center;
      position: relative; }
    .pe-dependency-help > summary { display: flex; justify-content: center;
      align-items: center; border: 1px solid #8888; border-radius: 50%;
      width: 1.35rem; height: 1.35rem; cursor: pointer; font-size: .72rem;
      list-style: none; user-select: none; }
    .pe-dependency-help > summary::-webkit-details-marker { display: none; }
    .pe-dependency-help > p { box-sizing: border-box; position: absolute;
      right: 0; top: 1.5rem; z-index: 4; width: min(300px, 95%);
      border: 1px solid #8888; border-radius: .35rem; padding: .7rem;
      font-size: .82rem; line-height: var(--book-note-leading);
      background: #f8f9fa; color: #171717; box-shadow: 0 5px 14px #0003; }
    html[data-book-theme="dark"] .pe-dependency-help > p {
      background: #282d35; color: #f4f4f4; }
    .pe-foundation-strip {
      display: inline-flex; gap: .55rem; flex-wrap: wrap; align-items: baseline;
      font-size: .79rem; font-weight: normal; margin-left: auto;
      justify-content: flex-end;
    }
    .pe-foundation-strip .pe-foundation-prefix { opacity: .67; font-size: .73rem; }
    .pe-foundation-strip .pe-foundation-symbol { opacity: .52; color: inherit; }
    .pe-foundation-strip .pe-foundation-symbol.is-reserved { opacity: .36; }
    .pe-foundation-strip .pe-foundation-symbol.is-used {
      opacity: 1; color: #896622;
    }
    html[data-book-theme="dark"] .pe-foundation-strip .pe-foundation-symbol.is-used {
      color: #d7bc77;
    }
    .pe-foundation-strip .pe-foundation-extension { font-size: .72rem; }
    .pe-foundation-strip .pe-foundation-unknown { opacity: .7; }
    .pe-foundations { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem;
      margin: .6rem 0 .5rem; }
    .pe-foundation-axiom { border: 1px solid #8888; border-radius: .35rem;
      padding: .2rem .5rem; font-size: .88rem; font-weight: 650; }
    .pe-foundation-axiom a { text-decoration: none !important; }
    .pe-dependency-coverage { font-size: .78rem; opacity: .75; margin: .4rem 0 1rem; }
    .pe-dependency-panel h3 { font-size: .9rem; font-weight: 650; margin: 1rem 0 .45rem; }
    .pe-dependency-tree, .pe-dependency-tree ul, .pe-dependency-problems ul {
      margin: 0; padding: 0 0 0 1.05rem; list-style: none; }
    .pe-dependency-tree { padding-left: .25rem; }
    .pe-dependency-tree li { margin: .45rem 0; line-height: 1.45; }
    .pe-dependency-tree ul { margin-left: .35rem; border-left: 1px solid #8885; }
    .pe-dependency-tree summary { cursor: pointer; }
    .pe-dependency-tree details > summary::marker { color: #888; }
    .pe-dependency-tree a, .pe-dependency-problems a { color: inherit;
      text-decoration: underline; text-underline-offset: 2px; }
    .pe-dependency-axiom { font-weight: 550; }
    .pe-dependency-warning { font-size: .81rem; opacity: .8; }
    .pe-dependency-problems { margin: .8rem 0; font-size: .8rem; opacity: .9; }
    .pe-dependency-problems summary { cursor: pointer; }

    html.proof-explorer-mode body { overflow: hidden !important; }
    @media (max-width: 760px) {
      .pe-workspace { flex-direction: column; }
      .pe-dependency-panel { width: 100%; max-width: none; min-width: 0;
        max-height: 39vh; border-left: 0; border-top: 1px solid #888; }
    }
  `;
  document.head.append(style);

  const originalPageURL = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete(PARAM);
    url.searchParams.delete('proof-guide');
    return url;
  };

  function makeExplorer(proofs, requested) {
    const ordinal = Number(requested);
    const numbered = /^\d+$/.test(requested) &&
      Number.isSafeInteger(ordinal) && ordinal >= 1;
    let selected;
    if (numbered) {
      // Preserve the existing sidebar-based entry route unchanged.
      selected = proofs[ordinal - 1];
    } else {
      // A standalone explorerderivation is addressed by its stable LaTeX ID.
      const matches = [...document.querySelectorAll('.explorerderivation')]
        .filter(proof =>
          proof.style.getPropertyValue('--explorer-id').trim() === requested);
      selected = matches.length === 1 ? matches[0] : undefined;
      if (matches.length > 1) {
        console.error(`Proof Explorer: duplicate derivation ID "${requested}".`);
      }
    }

    const overlay = document.createElement('div');
    overlay.className = 'proof-explorer-overlay';
    const toolbar = document.createElement('header');
    toolbar.className = 'proof-explorer-toolbar';
    const heading = document.createElement('strong');
    heading.className = 'proof-explorer-title';
    heading.textContent = numbered
      ? `Proof Explorer · ${ordinal}`
      : 'Proof Explorer';
    toolbar.append(heading);

    const button = (name, label) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = label;
      element.setAttribute('aria-label', name);
      toolbar.append(element);
      return element;
    };
    const minus = button('Zoom out', '−');
    const plus = button('Zoom in', '+');
    const fitButton = button('Fit proof to window', 'Fit');
    const back = document.createElement('a');
    back.textContent = 'Back to textbook';
    back.href = originalPageURL().href;
    toolbar.append(back);

    const viewport = document.createElement('main');
    viewport.className = 'proof-explorer-viewport';
    viewport.setAttribute('aria-label', 'Proof canvas');
    const stage = document.createElement('div');
    stage.className = 'proof-explorer-stage';
    viewport.append(stage);
    // A screen-space SVG layer draws the horizontal inference bars after
    // projecting their positions from the zoomable proof. Its strokes never
    // inherit the stage's CSS scale, so they remain one screen pixel wide.
    const svgNS = 'http://www.w3.org/2000/svg';
    const lineLayer = document.createElementNS(svgNS, 'svg');
    lineLayer.classList.add('pe-inference-lines');
    lineLayer.setAttribute('aria-hidden', 'true');
    const solidLines = document.createElementNS(svgNS, 'path');
    const dashedLines = document.createElementNS(svgNS, 'path');
    dashedLines.setAttribute('stroke-dasharray', '4 3');
    lineLayer.append(solidLines, dashedLines);
    viewport.append(lineLayer);
    overlay.append(toolbar, viewport);
    document.body.append(overlay);
    document.documentElement.classList.add('proof-explorer-mode');

    if (!selected) {
      stage.textContent = 'This proof could not be found on this page.';
      minus.disabled = plus.disabled = fitButton.disabled = true;
      return;
    }
    // MOVE, don't clone: MathJax's SVG glyph definitions stay in this document.
    selected.hidden = false;
    stage.append(selected);

    let scale = 1;
    let x = 0;
    let y = 0;
    let lineGeometry = [];
    // Coordinates in lineGeometry are local to the *untransformed* stage.
    // Converting them to viewport coordinates on every zoom/pan avoids CSS
    // border rasterization and keeps solid/dashed strokes pixel-crisp.
    const paintLines = () => {
      const dpr = window.devicePixelRatio || 1;
      const physicalWidth = Math.max(1, Math.round(dpr));
      const lineWidth = physicalWidth / dpr;
      solidLines.setAttribute('stroke-width', String(lineWidth));
      dashedLines.setAttribute('stroke-width', String(lineWidth));
      const odd = physicalWidth % 2 === 1;
      const alignY = value => (Math.round(value * dpr - (odd ? .5 : 0)) + (odd ? .5 : 0)) / dpr;
      const solid = [], dashed = [];
      const width = viewport.clientWidth, height = viewport.clientHeight;
      for (const line of lineGeometry) {
        const left = x + line.left * scale;
        const right = x + line.right * scale;
        const screenY = y + line.y * scale;
        if (right < 0 || left > width || screenY < -2 || screenY > height + 2) continue;
        const yy = alignY(screenY);
        const xx1 = Math.round(left * dpr) / dpr;
        // A very short line can round to zero pixels at extreme zoom;
        // give every nonempty, onscreen inference at least one physical pixel.
        const xx2 = Math.max(Math.round(right * dpr) / dpr, xx1 + 1 / dpr);
        (line.dashed ? dashed : solid).push(`M${xx1} ${yy}H${xx2}`);
      }
      solidLines.setAttribute('d', solid.join(' '));
      dashedLines.setAttribute('d', dashed.join(' '));
    };
    const paint = () => {
      stage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
      paintLines();
      // Optional commentary follows the screen-space position of the proof.
      stage.dispatchEvent(new CustomEvent('stch:proof-view-changed', {bubbles:true}));
    };
    // Called after a proof is redrawn and its visible inference-line lengths
    // have been trimmed. Only positions are measured; nothing is reflowed.
    stage.proofExplorerSyncLines = () => {
      const stageRect = stage.getBoundingClientRect();
      const displayedScale = stage.offsetWidth ? stageRect.width / stage.offsetWidth : scale;
      const result = [];
      if (!Number.isFinite(displayedScale) || displayedScale <= 0) return;
      for (const bar of stage.querySelectorAll('.pe-tree .pe-bar')) {
        if (bar.classList.contains('pe-none')) continue;
        const row = bar.closest('.pe-rule-row');
        if (!row) continue;
        const left = Number.parseFloat(bar.style.getPropertyValue('--pe-line-left'));
        const length = Number.parseFloat(bar.style.getPropertyValue('--pe-line-width'));
        if (!Number.isFinite(left) || !Number.isFinite(length) || length <= 0) continue;
        const rowRect = row.getBoundingClientRect();
        const rowLeft = (rowRect.left - stageRect.left) / displayedScale;
        const rowY = (rowRect.top + rowRect.height / 2 - stageRect.top) / displayedScale;
        result.push({ left: rowLeft + left, right: rowLeft + left + length,
                      y: rowY, dashed: bar.classList.contains('pe-dashed') });
      }
      lineGeometry = result;
      paintLines();
    };
    window.addEventListener('resize', paintLines);
    stage.proofExplorerPanBy = (dx, dy) => {
      x += dx;
      y += dy;
      paint();
    };
    // Snapshots for explicit guide navigation; restore viewport only on
    // request, not while the reader is freely exploring.
    stage.proofExplorerGetView = () => ({x,y,scale});
    stage.proofExplorerSetView = saved => {
      if (!saved || ![saved.x,saved.y,saved.scale].every(Number.isFinite) || saved.scale<=0) return;
      x=saved.x; y=saved.y; scale=saved.scale; paint();
    };
    stage.proofExplorerKeepVisible = () => {
      const proof=stage.querySelector('.pe-tree');
      if (!proof) return;
      const v=viewport.getBoundingClientRect(), b=proof.getBoundingClientRect(), pad=20;
      if (b.width<=v.width-2*pad) {
        if (b.left<v.left+pad) x+=v.left+pad-b.left;
        else if (b.right>v.right-pad) x+=v.right-pad-b.right;
      }
      if (b.height<=v.height-2*pad) {
        if (b.top<v.top+pad) y+=v.top+pad-b.top;
        else if (b.bottom>v.bottom-pad) y+=v.bottom-pad-b.bottom;
      }
      paint();
    };
    // Expansion can alter the content width dramatically.  If the proof fits
    // at the current zoom, center it in the unused viewport space.  Otherwise
    // keep the user's current pan/zoom rather than unexpectedly zooming out.
    stage.proofExplorerCenterIfFits = () => {
      const proof = stage.querySelector('.pe-tree');
      if (!proof) return;
      const view = viewport.getBoundingClientRect();
      const bounds = proof.getBoundingClientRect();
      if (bounds.width < view.width - 40) {
        x += (view.left + view.width / 2) - (bounds.left + bounds.right) / 2;
      }
      if (bounds.height < view.height - 40) {
        y += (view.top + view.height / 2) - (bounds.top + bounds.bottom) / 2;
      }
      paint();
    };
    // Center the completed guide on the full canvas. Keep the current
    // magnification when it fits; reduce it only as much as necessary.
    // All ordinary reader input cancels this optional camera motion.
    let guideCameraFrame=0;
    const cancelGuideCamera=()=>{
      if(guideCameraFrame)cancelAnimationFrame(guideCameraFrame);
      guideCameraFrame=0;
      delete stage.dataset.peGuideCamera;
    };
    stage.proofExplorerCancelGuideCamera=cancelGuideCamera;
    stage.proofExplorerCenterComplete=()=>{
      cancelGuideCamera();
      const proof=stage.querySelector('.pe-tree');
      if(!proof)return;
      const v=viewport.getBoundingClientRect(),b=proof.getBoundingClientRect();
      if(b.width<=0||b.height<=0||v.width<=48||v.height<=48)return;
      const ratio=Math.min(1,(v.width-48)/b.width,(v.height-48)/b.height);
      const target={
        x:(v.width-b.width*ratio)/2-(b.left-v.left-x)*ratio,
        y:(v.height-b.height*ratio)/2-(b.top-v.top-y)*ratio,
        scale:scale*ratio
      };
      if(![target.x,target.y,target.scale].every(Number.isFinite)||target.scale<=0)return;
      if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
        stage.proofExplorerSetView(target);return;
      }
      const from={x,y,scale},start=performance.now();
      stage.dataset.peGuideCamera='moving';
      const frame=now=>{
        const t=Math.min(1,Math.max(0,(now-start)/420));
        const eased=1-Math.pow(1-t,3);
        stage.proofExplorerSetView({
          x:from.x+(target.x-from.x)*eased,
          y:from.y+(target.y-from.y)*eased,
          scale:from.scale+(target.scale-from.scale)*eased
        });
        if(t<1)guideCameraFrame=requestAnimationFrame(frame);
        else cancelGuideCamera();
      };
      guideCameraFrame=requestAnimationFrame(frame);
    };
    viewport.addEventListener('pointerdown',cancelGuideCamera,{capture:true});
    viewport.addEventListener('wheel',cancelGuideCamera,{capture:true,passive:true});
    window.addEventListener('resize',cancelGuideCamera);
    toolbar.addEventListener('click',cancelGuideCamera,{capture:true});
    stage.addEventListener('stch:proof-will-render',cancelGuideCamera);
    const fit = () => {
      const w = Math.max(stage.offsetWidth, 1);
      const h = Math.max(stage.offsetHeight, 1);
      const vw = viewport.clientWidth;
      const vh = viewport.clientHeight;
      scale = Math.min(1, (vw - 48) / w, (vh - 48) / h);
      if (!Number.isFinite(scale) || scale <= 0) scale = 1;
      x = (vw - w * scale) / 2;
      y = (vh - h * scale) / 2;
      paint();
    };
    const zoom = (factor, clientX, clientY) => {
      const rect = viewport.getBoundingClientRect();
      const cx = clientX - rect.left;
      const cy = clientY - rect.top;
      const next = Math.max(0.05, Math.min(6, scale * factor));
      const ratio = next / scale;
      x = cx - (cx - x) * ratio;
      y = cy - (cy - y) * ratio;
      scale = next;
      paint();
    };
    const zoomInPlace = factor => {
      const r = viewport.getBoundingClientRect();
      zoom(factor, r.left + r.width / 2, r.top + r.height / 2);
    };
    minus.addEventListener('click', () => zoomInPlace(1 / 1.25));
    plus.addEventListener('click', () => zoomInPlace(1.25));
    fitButton.addEventListener('click', fit);
    viewport.addEventListener('wheel', event => {
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * 0.001), event.clientX, event.clientY);
    }, { passive: false });

    let dragging = null;
    viewport.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('a, button')) return;
      dragging = { px: event.clientX, py: event.clientY, x, y };
      viewport.classList.add('dragging');
      viewport.setPointerCapture(event.pointerId);
    });
    viewport.addEventListener('pointermove', event => {
      if (!dragging) return;
      x = dragging.x + event.clientX - dragging.px;
      y = dragging.y + event.clientY - dragging.py;
      paint();
    });
    const endDrag = () => {
      dragging = null;
      viewport.classList.remove('dragging');
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);

    // Internal proof links should return to the textbook, not scroll behind the overlay.
    stage.addEventListener('click', event => {
      const link = event.target.closest('a[href]');
      if (!link) return;
      const href = link.getAttribute('href') || link.getAttribute('xlink:href');
      if (!href) return;
      const destination = new URL(href, window.location.href);
      if (destination.origin === location.origin &&
          destination.pathname === location.pathname) {
        destination.searchParams.delete(PARAM);
        destination.searchParams.delete('proof-guide');
        event.preventDefault();
        location.assign(destination.href);
      }
    });

    // The basic viewer may start before or after the enhanced renderer.
    // Once that renderer has installed its tree, its camera (including
    // an optional guide's opening zoom) takes precedence over startup Fit.
    requestAnimationFrame(() => {
      if (!stage.querySelector('.pe-tree')) fit();
    });
  }

  function initialize() {
    // gentzen.js has already moved the derivations into this panel.
    const panel = document.getElementById('gentzen-panel');
    const proofs = panel ? [...panel.querySelectorAll('.formalderivation')] : [];
    const requested = new URLSearchParams(location.search).get(PARAM);
    if (requested !== null) {
      makeExplorer(proofs, requested);
      return;
    }
    if (!panel || !proofs.length) return;

    // Each card has its own launcher; its ordinal remains the authored
    // DOM order, independent of the current vertical placement.
    proofs.forEach((proof,index)=>{
      const card=proof.closest('.gentzen-panel-card');
      const header=card?.querySelector('.gentzen-panel-header');
      const close=header?.querySelector('.gentzen-close');
      if(!header||!close) return;
      const launch=document.createElement('a');
      launch.textContent='Open in Proof Explorer';
      launch.className='proof-explorer-launch';
      launch.target='_blank';launch.rel='noopener';
      if(proof.dataset.landingDemo==='true'){
        // The normal contextual launcher is the sole guided entry on Home.
        const url=new URL('Axiom-Extensionality.html',originalPageURL());
        url.searchParams.set(PARAM,'mutual-inclusion');
        url.searchParams.set('proof-guide','1');
        launch.href=url.href;
      }else{
        const url=originalPageURL();
        url.searchParams.set(PARAM,String(index+1));url.hash='';launch.href=url.href;
      }
      header.insertBefore(launch,close);
    });

  }

  const start = () => {
    const promise = window.MathJax?.startup?.promise;
    if (promise?.then) {
      promise.then(() => requestAnimationFrame(initialize),
                   () => requestAnimationFrame(initialize));
    } else {
      requestAnimationFrame(initialize);
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();


/* Proof Explorer 0.2: show a separately authored full derivation when supplied.
   Append AFTER the existing Proof Explorer add-on in assets/gentzen.js. */
(() => {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('proof-explorer')) return;

  function replaceWithFullProof() {
    const stage = document.querySelector('.proof-explorer-stage');
    // Direct entry has already placed the full derivation into the stage.
    if (stage?.querySelector(':scope > .explorerderivation')) return true;
    const snippet = stage?.querySelector(':scope > .formalderivation');
    if (!snippet) return false; // The original explorer has not opened yet.

    const key = snippet.style.getPropertyValue('--explorer-id').trim();
    if (!key) return true; // No separate version: keep the existing behavior.

    const matches = [...document.querySelectorAll('.explorerderivation')]
      .filter(el => el.style.getPropertyValue('--explorer-id').trim() === key);

    if (matches.length !== 1) {
      console.warn(
        `Proof Explorer: expected one full derivation for "${key}", found ${matches.length}. ` +
        'Showing the sidebar derivation instead.'
      );
      return true;
    }

    const full = matches[0];
    // The source-context marker lives on the sidebar version, because that
    // is what the reader opened.  Keep it when swapping in the complete tree.
    if (snippet.dataset.peContextId && !full.dataset.peContextId) {
      full.dataset.peContextId = snippet.dataset.peContextId;
    }
    snippet.replaceWith(full); // Move rather than clone; preserve MathJax SVG data.
    full.hidden = false;

    // The original explorer has already fitted the snippet. Refit the full tree.
    requestAnimationFrame(() => {
      document.querySelector(
        '.proof-explorer-toolbar button[aria-label="Fit proof to window"]'
      )?.click();
    });
    return true;
  }

  function start() {
    if (replaceWithFullProof()) return;
    const observer = new MutationObserver(() => {
      if (replaceWithFullProof()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();



/* Proof Explorer 1.1 — unique existence and proposition forwarding.
   REPLACES the complete 1.0 expansion add-on (the final IIFE).
   Keep viewer 0.1, full-proof substitution 0.2 and proofExplorerPanBy.
   Registry version 7 is generated by scripts/build_proof_registry.py.
   This explores authored proofs; it does not verify logical correctness. */
(() => {
  'use strict';
  if (!new URLSearchParams(location.search).has('proof-explorer')) return;

  const LINK_PREFIX = '#proof-expand-rule-';
  const PROP_LINK_PREFIX = '#proof-expand-prop-';
  const style = document.createElement('style');
  style.textContent = `
    .proof-explorer-stage svg a[href^="${LINK_PREFIX}"],
    .proof-explorer-stage svg a[href^="${PROP_LINK_PREFIX}"] { cursor: zoom-in; }
    .proof-explorer-stage svg a[href^="${LINK_PREFIX}"]:hover,
    .proof-explorer-stage svg a[href^="${PROP_LINK_PREFIX}"]:hover { opacity: .62; }
    .proof-explorer-expansion-note { font: inherit; font-size: .85rem; opacity: .85; }
    .proof-explorer-provenance { font: inherit; font-size: .85rem; margin-left: .5rem; }
    .proof-explorer-provenance a { text-decoration: underline; }
    .proof-explorer-toolbar button:disabled { opacity: .4; cursor: default; }
  `;
  document.head.append(style);

  function braced(text, from) {
    let i = from;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] !== '{') return null;
    const start = i;
    let depth = 0;
    for (; i < text.length; i++) {
      if (text[i] === '\\' && (text[i + 1] === '{' || text[i + 1] === '}')) {
        i++;
        continue;
      }
      if (text[i] === '{') depth++;
      else if (text[i] === '}' && --depth === 0) {
        return {content: text.slice(start + 1, i), start, end: i + 1};
      }
    }
    return null;
  }

  // Tokenwise substitution: do not replace symbols inside command names.
  // As in v0.5, schematic metavariables are single (possibly indexed) symbols.
  // Restricted quantifiers are indivisible control tokens. In particular,
  // the S in \\forall_S and \\exists_S is NOT a substitutable variable.
  // Accept the literal source spelling and Lwarp's escaped-underscore form.
  const TOKEN = /\\(?:forall|exists)(?:_S|\s*\\_S)|\\[A-Za-z@]+|\\.|[A-Za-z](?:_\{?[0-9]+\}?)?|[0-9]+|\s+|[^\s]/g;
  const SIMPLE_VAR = /^(?:[A-Za-z](?:_\{?[0-9]+\}?)?|\\[A-Za-z]+)$/;
  // Quantifier binders may also use control-word display names, e.g. \\xi.
  const BINDER_VAR = /^(?:[A-Za-z]|\\[A-Za-z]+)(?:_\{?[0-9]+\}?)?$/;
  function mathTokens(source) {
    const s = canonicalMathSource(source.trim()
      .replace(/^\\\(\s*/, '').replace(/\s*\\\)$/, '')
      .replace(/^\$\s*/, '').replace(/\s*\$$/, ''));
    return (s.match(TOKEN) || []).filter(token => !/^\s+$/.test(token));
  }

  function unify(schematic, actual, metavariables, bindings) {
    const lhs = mathTokens(schematic);
    const rhs = mathTokens(actual);
    if (lhs.length !== rhs.length) return false;
    for (let i = 0; i < lhs.length; i++) {
      const expected = lhs[i];
      const value = rhs[i];
      if (!metavariables.includes(expected)) {
        if (expected !== value) return false;
      } else {
        if (!SIMPLE_VAR.test(value)) return false;
        if (bindings[expected] !== undefined && bindings[expected] !== value) return false;
        bindings[expected] = value;
      }
    }
    return true;
  }

  function matchRule(rule, premises, conclusion) {
    if (premises.length !== rule.premises.length) return null;
    // The two premises of a binary inference may be displayed in either order.
    // Record which actual subtree belongs in each schematic premise slot.
    const orders = [premises.map((_, i) => i)];
    if (premises.length === 2) orders.push([1, 0]);
    for (const order of orders) {
      const bindings = Object.create(null);
      const premisesMatch = rule.premises.every((schema, i) =>
        unify(schema, premises[order[i]], rule.vars, bindings)
      );
      if (premisesMatch && unify(rule.conclusion, conclusion, rule.vars, bindings)) {
        return {bindings, order};
      }
    }
    return null;
  }

  // Extract quantifier binders from FORMULAS, rather than scanning arbitrary
  // TeX strings. Fail closed if a replacement could become captured by a
  // binder already present in the schematic formula. This is deliberately
  // conservative: unsupported alpha-conversion must not change a theorem.
  function quantifiedVariables(formula) {
    const tokens = mathTokens(formula);
    const binders = new Set();
    for (let i = 0; i < tokens.length; ++i) {
      if (!['\\forall', '\\exists', '\\forall_S', '\\exists_S', '\\Unique'].includes(tokens[i])) continue;
      let j = i + 1;
      if (tokens[i] === '\\exists' && tokens[j] === '!') j++;
      if (BINDER_VAR.test(tokens[j] || '')) binders.add(tokens[j]);
    }
    return binders;
  }

  function substituteFormula(formula, substitutions) {
    const binders = quantifiedVariables(formula);
    const variables = new Set(mathTokens(formula).filter(token => BINDER_VAR.test(token)));
    // Renaming a binder is legal only when no *other* variable in the
    // formula would acquire that binder's new name. This also handles
    // simultaneous replacements (A -> B, B -> C) without false alarms.
    for (const binder of binders) {
      const after = Object.prototype.hasOwnProperty.call(substitutions, binder)
        ? substitutions[binder] : binder;
      for (const variable of variables) {
        if (variable === binder) continue;
        const mapped = Object.prototype.hasOwnProperty.call(substitutions, variable)
          ? substitutions[variable] : variable;
        const term=mapped!==variable && builderTokens(mapped).includes('\\{')
          ? builderTokens(mapped) : null;
        const general=term && parseGeneralBuilder(term);
        // A whole class term can contain a parameter free for a binder
        // introduced by the template. The same name bound by the term's
        // own general builder is harmless. Nested ambiguous scopes are
        // conservatively rejected until a full binder-aware parser exists.
        const termCapture=term && term.includes(after) &&
          general?.binder!==after;
        const namedTokens = mapped!==variable ? builderTokens(mapped) : [];
        const named = namedClassTermAt(namedTokens);
        const namedCapture = named && named.length===namedTokens.length && named.parameter===after;
        if (mapped === after || termCapture || namedCapture) {
          throw new Error(`Unsafe proof substitution: ${variable} would be captured by bound ${after}`);
        }
      }
    }
    return formula.replace(TOKEN, token =>
      Object.prototype.hasOwnProperty.call(substitutions, token)
        ? substitutions[token] : token
    );
  }

  // Conjunction Congruence has formula-valued metavariables P, Q, and S.
  // Match its outer connective structure rather than requiring single tokens.
  function splitConFormula(tex, connective) {
    let body = bareMath(tex).trim();
    while (balancedOuterParen(body)) body = body.slice(1, -1).trim();
    const operator = '\\' + connective;
    let parentheses = 0, braces = 0, brackets = 0;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '\\') {
        if (parentheses === 0 && braces === 0 && brackets === 0 &&
            body.startsWith(operator, i) &&
            !/[A-Za-z]/.test(body[i + operator.length] || '')) {
          const left = body.slice(0, i).trim();
          const right = body.slice(i + operator.length).trim();
          return left && right ? [left, right] : null;
        }
        // Skip a TeX command so its letters are not interpreted as grouping.
        const command = body.slice(i).match(/^\\[A-Za-z@]+|^\\./);
        if (command) { i += command[0].length - 1; continue; }
      }
      if (body[i] === '{') braces++;
      else if (body[i] === '}') braces--;
      else if (body[i] === '(') parentheses++;
      else if (body[i] === ')') parentheses--;
      else if (body[i] === '[') brackets++;
      else if (body[i] === ']') brackets--;
      if (parentheses < 0 || braces < 0 || brackets < 0) return null;
    }
    return null;
  }

  function matchAndConApplication(rule, branches, conclusion) {
    if (branches.length !== 1) return null;
    const premise = splitConFormula(branches[0].formula, 'leftrightarrow');
    const result = splitConFormula(conclusion, 'leftrightarrow');
    if (!premise || !result) return null;
    const left = splitConFormula(result[0], 'land');
    const right = splitConFormula(result[1], 'land');
    if (!left || !right) return null;
    let side, context;
    if (formulaKey(left[0]) === formulaKey(right[0]) &&
        formulaKey(left[1]) === formulaKey(premise[0]) &&
        formulaKey(right[1]) === formulaKey(premise[1])) {
      side = 'left'; context = left[0];
    } else if (formulaKey(left[1]) === formulaKey(right[1]) &&
        formulaKey(left[0]) === formulaKey(premise[0]) &&
        formulaKey(right[0]) === formulaKey(premise[1])) {
      side = 'right'; context = left[1];
    } else return null;
    // Parenthesize substitutions so any embedded connectives retain scope.
    const group = s => `(${s.trim()})`;
    return {bindings: {
      P: group(premise[0]), Q: group(premise[1]), S: group(context)
    }, order: [0], andConSide: side};
  }

  // Locate inference nodes by executing the bussproofs stack operations.
  // For each subtree, retain the actual TeX source span: this is what must be
  // grafted into the defining derivation, not just the premise's last formula.
  // Labels are metadata, not formulas. Math-mode delimiters are formatting:
  // RightLabel{3}, RightLabel{\(3\)}, RightLabel{$3$}, and their schematic
  // equivalents have the same identity. Record source offsets so renumbering
  // changes ONLY the assumption tokens, preserving the authored TeX.
  function labelProjection(source) {
    const chars = [], offsets = [];
    const markup = /\\\(|\\\)|\\\[|\\\]|\$|\s+/g;
    let start = 0, match;
    while ((match = markup.exec(source))) {
      for (let i = start; i < match.index; ++i) {
        chars.push(source[i]); offsets.push(i);
      }
      start = markup.lastIndex;
    }
    for (let i = start; i < source.length; ++i) {
      chars.push(source[i]); offsets.push(i);
    }
    return {key: chars.join(''), offsets};
  }

  function normalizeRuleLabel(text) {
    const key=canonicalMathSource(labelProjection(text || '').key);
    const cb=key.replace(/\\(?:mathrm|text)\{([^{}]*)\}/g,'$1')
      .replace(/\{(\\in|=)\}/g,'$1').replace(/_\{([12])\}/g,'_$1');
    return /^(?:B?CB)(?:\\in|=)-(?:I|E)(?:_[12])?$/.test(cb)?cb:key;
  }

  function labelNumbers(label) {
    const compact = normalizeRuleLabel(label);
    if (/^[1-9]\d*$/.test(compact)) return [compact];
    const match = compact.match(/,([1-9]\d*(?:,[1-9]\d*)*)$/);
    return match ? match[1].split(',') : [];
  }

  function rewrittenLabelNumbers(label, renaming) {
    const {key, offsets} = labelProjection(label);
    let spans = [];
    if (/^[1-9]\d*$/.test(key)) {
      spans = [{start: 0, end: key.length, token: key}];
    } else {
      const match = /,([1-9]\d*(?:,[1-9]\d*)*)$/.exec(key);
      if (match) {
        const start = key.length - match[1].length;
        const re = /[1-9]\d*/g;
        let part;
        while ((part = re.exec(match[1]))) {
          spans.push({start: start + part.index,
                      end: start + part.index + part[0].length,
                      token: part[0]});
        }
      }
    }
    for (const span of spans.reverse()) {
      const replacement = renaming.get(span.token);
      if (replacement === undefined || replacement === span.token) continue;
      const from = offsets[span.start], to = offsets[span.end - 1] + 1;
      label = label.slice(0, from) + replacement + label.slice(to);
    }
    return label;
  }

  // Restricted-quantifier rules use a FORMULA metavariable. The ordinary
  // single-symbol unifier cannot recognize these. We parse the particular
  // quantified formula instead, checking that its matrix is instantiated
  // consistently with the actual premise or subderivation.
  function bareMath(formula) {
    let s = formula.trim();
    if (s.startsWith('\\(') && s.endsWith('\\)')) s = s.slice(2, -2).trim();
    return s;
  }

  function balancedOuterParen(text) {
    if (!text.startsWith('(') || !text.endsWith(')')) return false;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')' && --depth === 0 && i !== text.length - 1) return false;
    }
    return depth === 0;
  }

  function formulaKey(formula) {
    let s = bareMath(formula);
    while (balancedOuterParen(s)) s = s.slice(1, -1).trim();
    return mathTokens(s).filter(t => !['\\,', '\\;', '\\:', '\\!', '\\quad', '\\qquad'].includes(t)).join('');
  }

  function restrictedQuantifier(formula, expected) {
    let s = canonicalMathSource(bareMath(formula));
    const prefix = '\\' + expected + '_S';
    if (!s.startsWith(prefix)) return null;
    s = s.slice(prefix.length);
    const match = s.match(/^\s*(\\[A-Za-z]+|[A-Za-z](?:_\{?[0-9]+\}?)?)/);
    if (!match) return null;
    const binder = match[1];
    if (!SIMPLE_VAR.test(binder) && !/^\\[A-Za-z]+$/.test(binder)) return null;
    s = s.slice(match[0].length).replace(/^(?:\s|\\[,;:!])+/, '').trim();
    return s ? {binder, body: s} : null;
  }

  // Lwarp / MathJax can turn the authored restricted quantifier \forall_S
  // into \forall \_S (likewise for \exists_S). Normalize both spellings
  // while MATCHING formulas and labels; do not change the rendered source.
  // The preamble also defines \Unique as \mathop{\exists^{\leq 1}}.
  // Centralize these source-equivalent math spellings in ONE normalizer,
  // rather than duplicating ad-hoc fixes across specialized rule matchers.
  function canonicalMathSource(source) {
    return source
      .replace(/\\(forall|exists)\s*\\?_S\b/g, (_, quantifier) => `\\${quantifier}_S`)
      .replace(
        /\\exists\s*\^\s*(?:\{\s*\\(?:leqslant|leq|le)\s*1\s*\}|\\(?:leqslant|leq|le)\s*1)/g,
        '\\Unique'
      )
      .replace(/\\mathop\s*\{\s*\\Unique\s*\}/g, '\\Unique');
  }

  // Unique-existence notation is intentionally unrestricted here.
  // The quantifier parses a complete matrix, rather than a single symbol.
  // All three forms must have the same binder and matrix (no alpha conversion).
  // Parse the quantifier's prefix, but preserve the matrix as original TeX.
  // Token-joining a formula without separators is unsafe: "\\in A" would
  // become the nonexistent command "\\inA", and "\\forall_S x" can become
  // "\\forall_Sx".  Normalization is only for recognition, not re-rendering.
  function uniqueQuantifier(formula, expected) {
    let source = canonicalMathSource(bareMath(formula));
    const prefix = expected === 'exact' ? /^\\exists\s*!/ :
      expected === 'atmostone' ? /^\\Unique\b/ : /^\\exists\b(?!\s*!)/;
    const head = source.match(prefix);
    if (!head) return null;
    source = source.slice(head[0].length)
      .replace(/^(?:\s|\\[,;:!])+/, '');
    const bound = source.match(/^([A-Za-z](?:_\{?[0-9]+\}?)?)/);
    if (!bound || !SIMPLE_VAR.test(bound[1])) return null;
    const binder = bound[1];
    const body = source.slice(bound[0].length)
      .replace(/^(?:\s|\\[,;:!])+/, '').trim();
    return body ? {binder, body} : null;
  }

  function identicalUniqueFormula(a, b) {
    return a && b && a.binder === b.binder &&
      formulaKey(a.body) === formulaKey(b.body);
  }

  function matchUniqueApplication(rule, branches, conclusion) {
    if (rule.variant === 'intro') {
      const q = uniqueQuantifier(conclusion, 'exact');
      if (!q || branches.length !== 2) return null;
      for (const order of [[0, 1], [1, 0]]) {
        const exists = uniqueQuantifier(branches[order[0]].formula, 'exists');
        const atmost = uniqueQuantifier(branches[order[1]].formula, 'atmostone');
        if (identicalUniqueFormula(q, exists) && identicalUniqueFormula(q, atmost)) {
          return {bindings: {}, order, unique: q};
        }
      }
      return null;
    }
    if (branches.length !== 1) return null;
    const q = uniqueQuantifier(branches[0].formula, 'exact');
    const target = uniqueQuantifier(conclusion,
      rule.variant === 'existence' ? 'exists' : 'atmostone');
    return identicalUniqueFormula(q, target)
      ? {bindings: {}, order: [0], unique: q} : null;
  }

  // At-most-one introduction: a complete subderivation of a=b from two
  // independently labelled assumptions phi(a), phi(b) is sufficient to
  // derive \Unique x phi(x). Both labels are discharged in the expansion.
  // This is a specialized FORMULA-metavariable rule, not ordinary unification.
  function uniquenessIntroTokens(formula) {
    const invisible = new Set([
      '\\bigl', '\\bigr', '\\Bigl', '\\Bigr', '\\left', '\\right',
      '\\,', '\\;', '\\:', '\\!', '\\quad', '\\qquad'
    ]);
    return forallStarTokens(canonicalMathSource(formula)).filter(t => !invisible.has(t));
  }

  function uniquenessIntroKey(formula) {
    return forallStarUnwrapTokens(uniquenessIntroTokens(formula)).join('');
  }

  function uniquenessIntroFresh(occupied) {
    for (const candidate of ['y', 'z', 'u', 'v', 'w', 't']) {
      if (!occupied.has(candidate)) {
        occupied.add(candidate);
        return candidate;
      }
    }
    for (let index = 0; ; index++) {
      const candidate = `z_{${index}}`;
      if (!occupied.has(forallStarVariableKey(candidate))) {
        occupied.add(forallStarVariableKey(candidate));
        return candidate;
      }
    }
  }

  function matchAtMostIntroduction(branch, conclusion, premiseSource, tags) {
    if (!tags || tags.length !== 2 || tags[0] === tags[1] ||
        /\\(?:vdots|cdots|ldots)\b/.test(premiseSource)) return null;
    const equality = uniquenessIntroTokens(branch.formula);
    if (equality.length !== 3 || equality[1] !== '=' ||
        !FORALL_STAR_VAR.test(equality[0]) ||
        !FORALL_STAR_VAR.test(equality[2])) return null;
    const [a, , b] = equality;
    if (a === b) return null;
    const quantified = uniquenessIntroTokens(conclusion);
    if (quantified[0] !== '\\Unique' || !FORALL_STAR_VAR.test(quantified[1] || '')) return null;
    const x = quantified[1];
    const body = quantified.slice(2);
    if (!body.length || a === x || b === x) return null;

    // The witnesses must be genuinely fresh for the quantified matrix;
    // reject possible capture or shadowing rather than guessing at binding.
    const inner = forallStarInnerBinders(body);
    if (!inner || inner.has(x) || inner.has(a) || inner.has(b) ||
        body.includes(a) || body.includes(b)) return null;
    const phi = value => forallStarJoin(body.map(token => token === x ? value : token));
    const expected = [phi(a), phi(b)];

    // Inspect DEPENDENCIES, not all historical assumption occurrences:
    // discharged temporary assumptions must not block this rule.
    const dependencies = forallStarDependencies(premiseSource);
    if (!dependencies) return null;
    const found = [0, 0];
    for (const leaf of dependencies) {
      const position = tags.indexOf(leaf.tag);
      if (position >= 0) {
        if (uniquenessIntroKey(leaf.formula) !== uniquenessIntroKey(expected[position])) return null;
        found[position]++;
      } else if (uniquenessIntroTokens(leaf.formula).some(t => t === a || t === b)) {
        return null;
      }
    }
    if (found.some(n => n === 0)) return null;

    // Do not allow an inner inference to have already discharged either
    // of the two chosen assumption classes.
    const labels = /\\(?:RightLabel|RL)\b/g;
    let label;
    while ((label = labels.exec(premiseSource))) {
      const arg = braced(premiseSource, labels.lastIndex);
      if (!arg) return null;
      labels.lastIndex = arg.end;
      const normalized = normalizeRuleLabel(arg.content);
      if (normalized.includes(',') && tags.some(tag => labelNumbers(arg.content).includes(tag))) return null;
    }
    return {a, b, x, body, tags, phi};
  }

  // Expand at-most-one introduction directly from its existing proof.
  // The premise tree contains open assumptions phi(a)^n and phi(b)^m.
  // Ordinary implication introduction discharges m, then n; two ordinary
  // universal introductions and the defining abbreviation complete the tree.
  // No conjunction assumption or replacement of premise leaves is necessary.
  function expandAtMostIntroduction(source, hit) {
    const info = hit.uniquenessIntro;
    const phi = info.phi;
    const [n, m] = info.tags;
    const a = info.a;
    const b = info.b;
    let replacement = hit.premiseSources[0];

    // Choose fresh *bound* variables, avoiding capture of any variable
    // already occurring in the actual source proof.
    const occupied = new Set([
      ...uniquenessIntroTokens(source), ...uniquenessIntroTokens(hit.originalConclusion)
    ].filter(token => FORALL_STAR_VAR.test(token)).map(forallStarVariableKey));
    const y = uniquenessIntroFresh(occupied);
    const z = uniquenessIntroFresh(occupied);
    const conditional = (u, v) => `(${phi(u)})\\to((${phi(v)})\\to ${u}=${v})`;

    replacement += `\n\\RightLabel{\\(\\to\\)-I, ${m}}\n` +
      `\\UnaryInfC{\\((${phi(b)})\\to ${a}=${b}\\)}\n` +
      `\\RightLabel{\\(\\to\\)-I, ${n}}\n` +
      `\\UnaryInfC{\\(${conditional(a, b)}\\)}\n` +
      `\\RightLabel{\\(\\forall\\)-I}\n` +
      `\\UnaryInfC{\\(\\forall ${z}\\,(${conditional(a, z)})\\)}\n` +
      `\\RightLabel{\\(\\forall\\)-I}\n` +
      `\\UnaryInfC{\\(\\forall ${y}\\forall ${z}\\,(${conditional(y, z)})\\)}\n` +
      `\\RightLabel{${hit.rule.definitionLabel}}\n\\dashedLine\n` +
      `\\UnaryInfC{${hit.originalConclusion}}`;
    return source.slice(0, hit.start) + replacement + source.slice(hit.end);
  }

  function uniqueTemplate(hit) {
    const {binder: x, body} = hit.unique;
    const exists = `\\exists ${x}\\,${body}`;
    const atmost = `\\Unique ${x}\\,${body}`;
    const conjunction = `\\((${exists})\\land ${atmost}\\)`;
    if (hit.rule.variant === 'intro') {
      return `@@PE_PREMISE_0@@\n@@PE_PREMISE_1@@\n` +
        `\\RightLabel{\\(\\land\\)-I}\n\\BinaryInfC{${conjunction}}\n` +
        `\\RightLabel{${hit.rule.definitionLabel}}\n\\dashedLine\n` +
        `\\UnaryInfC{${hit.originalConclusion}}`;
    }
    return `@@PE_PREMISE_0@@\n` +
      `\\RightLabel{${hit.rule.definitionLabel}}\n\\dashedLine\n` +
      `\\UnaryInfC{${conjunction}}\n` +
      `\\RightLabel{\\(\\land\\)-E}\n` +
      `\\UnaryInfC{${hit.originalConclusion}}`;
  }

  function setVariable(formula) {
    const match = bareMath(formula).match(/^\\Set\s*\(\s*(\\[A-Za-z]+|[A-Za-z](?:_\{?[0-9]+\}?)?)\s*\)$/);
    return match ? match[1] : null;
  }

  function appearsVariable(formula, variable) {
    return mathTokens(formula).includes(variable);
  }

  // This is deliberately conservative: we do not perform arbitrary capture-
  // avoiding substitution under nested binders. If a potentially interfering
  // binder occurs, the instance simply cannot be expanded by this version.
  function instantiatedMatrix(body, binder, witness) {
    const quant = /\\(?:forall|exists)(?:_S)?\s*(\\[A-Za-z]+|[A-Za-z](?:_\{?[0-9]+\}?)?)/g;
    let match;
    while ((match = quant.exec(body))) {
      if (match[1] === binder || match[1] === witness) return null;
    }
    try {
      return substituteFormula(body, {[binder]: witness});
    } catch {
      return null;
    }
  }

  // A deliberately small parser for *general class-builder membership*.
  // It understands the binder and nesting of {x | phi}; it does not parse all
  // of NBG or assert predicative admissibility. Unsupported substitutions
  // fail closed and remain unexpandable, never silently change a formula.
  const BUILDER_IGNORED = new Set(['\\,', '\\;', '\\:', '\\!', '\\quad', '\\qquad']);
  const BUILDER_SIZES = /^\\(?:left|right|middle|big|Big|bigg|Bigg)(?:[lrm])?$/;
  function builderTokens(formula) {
    return mathTokens(formula).filter(t => !BUILDER_IGNORED.has(t) && !BUILDER_SIZES.test(t))
      .map(t => t === '\\lbrace' ? '\\{' : t === '\\rbrace' ? '\\}' : t);
  }
  function builderJoin(tokens) {
    let text = '', preceding = '';
    for (const token of tokens) {
      // A TeX control word must not absorb the next bare symbol.
      if ((/^\\[A-Za-z@]+(?:_S)?$/.test(preceding) && /^[A-Za-z]/.test(token)) ||
          (BINDER_VAR.test(preceding) && BINDER_VAR.test(token))) text += ' ';
      text += token;
      preceding = token;
    }
    return text;
  }
  function builderEncloses(tokens, opener, closer) {
    if (tokens[0] !== opener || tokens[tokens.length - 1] !== closer) return false;
    let depth = 0;
    for (let i = 0; i < tokens.length; ++i) {
      if (tokens[i] === opener) depth++;
      else if (tokens[i] === closer && --depth === 0 && i !== tokens.length - 1) return false;
    }
    return depth === 0;
  }
  function builderStripGrouping(tokens) {
    while (builderEncloses(tokens, '(', ')') || builderEncloses(tokens, '{', '}')) {
      tokens = tokens.slice(1, -1);
    }
    return tokens;
  }
  // Russell subclass notation is an authored defined term, not an
  // atomic variable. Recognize its single class parameter explicitly.
  function namedClassTermAt(tokens, i = 0) {
    if (tokens[i] !== 'R' || tokens[i+1] !== '_') return null;
    const grouped = tokens[i+2] === '{';
    const parameter = tokens[i+(grouped?3:2)];
    if (!parameter || !BINDER_VAR.test(parameter) ||
        (grouped && tokens[i+4] !== '}')) return null;
    return {parameter, term:'R_{'+parameter+'}', length:grouped?5:3};
  }
  function builderFormulaKey(formula) {
    const tokens = builderStripGrouping(builderTokens(formula));
    const normalized = [];
    for(let i=0;i<tokens.length;) {
      const named=namedClassTermAt(tokens,i);
      if(named){normalized.push(named.term);i+=named.length;}
      else normalized.push(tokens[i++]);
    }
    return normalized.join('');
  }
  function parseGeneralBuilder(tokens) {
    if (!builderEncloses(tokens, '\\{', '\\}')) return null;
    let depth = 0, mid = -1;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token === '\\{') depth++;
      else if (token === '\\}') depth--;
      else if (depth === 1 && (token === '\\mid' || token === '|')) {
        if (mid !== -1) return null;
        mid = i;
      }
    }
    if (mid !== 2 || !BINDER_VAR.test(tokens[1]) || mid === tokens.length - 2) return null;
    return {binder: tokens[1], body: tokens.slice(mid + 1, -1), term: builderJoin(tokens)};
  }
  // Bounded builder syntax is a definitional abbreviation for a general
  // builder. Keep the binder explicit, since a formula may be substituted
  // for the defining condition (not just one variable).
  function parseBoundedBuilder(tokens) {
    if (!builderEncloses(tokens, '\\{', '\\}')) return null;
    if (!BINDER_VAR.test(tokens[1] || '') || tokens[2] !== '\\in') return null;
    let depth = 1, mid = -1;
    for (let i = 3; i < tokens.length - 1; i++) {
      if (tokens[i] === '\\{') depth++;
      if (tokens[i] === '\\}') depth--;
      if (depth === 1 && (tokens[i] === '\\mid' || tokens[i] === '|')) {
        if (mid !== -1) return null;
        mid = i;
      }
    }
    if (mid <= 3 || mid >= tokens.length - 2) return null;
    const container = builderJoin(builderStripGrouping(tokens.slice(3, mid)));
    if (!container) return null;
    return {binder: tokens[1], container, body: tokens.slice(mid + 1, -1),
      term: builderJoin(tokens)};
  }
  // Every free class-term position may contain a general or bounded builder.
  // In contrast, the bound variables and eigenvariables remain atomic.
  function builderClassArgument(tokens) {
    const data = builderStripGrouping(tokens);
    if (data.length === 1 && BINDER_VAR.test(data[0])) return data[0];
    const named = namedClassTermAt(data);
    if(named && named.length===data.length) return named.term;
    const term = parseGeneralBuilder(data) || parseBoundedBuilder(data);
    return term ? term.term : null;
  }
  function parseBoundedMembership(formula) {
    const pair = builderSplitBinary(builderTokens(formula), '\\in');
    if (!pair) return null;
    const witness = builderClassArgument(pair[0]);
    const builder = parseBoundedBuilder(pair[1]);
    return witness && builder ? {witness, ...builder} : null;
  }
  // Recognize a top-level operator while respecting braces and parentheses.
  function builderSplitBinary(tokens, op) {
    const data = builderStripGrouping(tokens);
    const opens = {'(': ')', '[': ']', '{': '}', '\\{' : '\\}' };
    const stack = [];
    let position = -1;
    for (let i = 0; i < data.length; i++) {
      const token = data[i];
      if (opens[token]) stack.push(opens[token]);
      else if ([')', ']', '}', '\\}'].includes(token)) {
        if (stack.pop() !== token) return null;
      } else if (token === op && !stack.length) {
        if (position !== -1) return null;
        position = i;
      }
    }
    if (stack.length || position < 1 || position >= data.length - 1) return null;
    return [builderStripGrouping(data.slice(0,position)),
            builderStripGrouping(data.slice(position+1))];
  }
  // Conjunction/negation congruence and biconditional symmetry operate on
  // whole formulas. Their earlier connective splitter recognized parentheses
  // and ordinary braces but not the escaped TeX braces of class-builder
  // terms. A connective *inside* {x | phi} is not a top-level connective.
  // Preserve the established parser when no builder is present.
  const splitConFormulaWithoutBuilders = splitConFormula;
  splitConFormula = function splitConFormulaWithBuilders(formula, connective) {
    const tokens = builderTokens(formula);
    if (!tokens.includes('\\{')) {
      return splitConFormulaWithoutBuilders(formula, connective);
    }
    const parts = builderSplitBinary(tokens, '\\' + connective);
    return parts ? parts.map(builderJoin) : null;
  };

  function matchBoundedBuilderApplication(rule, branches, conclusion) {
    const mode = rule.mode;
    if (!['bounded-i', 'bounded-e1', 'bounded-e2'].includes(mode)) return null;
    if (branches.length !== (mode === 'bounded-i' ? 2 : 1)) return null;
    const parsed = parseBoundedMembership(mode === 'bounded-i'
      ? conclusion : branches[0].formula);
    if (!parsed) return null;
    const instance = instantiateBuilderBody(parsed.body, parsed.binder, parsed.witness);
    if (instance === null) return null;
    if (mode === 'bounded-i') {
      for (const order of [[0, 1], [1, 0]]) {
        if (builderFormulaKey(branches[order[0]].formula) ===
              builderFormulaKey(`${parsed.witness}\\in ${parsed.container}`) &&
            builderFormulaKey(branches[order[1]].formula) ===
              builderFormulaKey(instance)) {
          return {bindings:{}, order,
            builder:{...parsed,instance}};
        }
      }
      return null;
    }
    const target = mode === 'bounded-e1'
      ? `${parsed.witness}\\in ${parsed.container}` : instance;
    return builderFormulaKey(conclusion) === builderFormulaKey(target)
      ? {bindings:{},order:[0],builder:{...parsed,instance}} : null;
  }
  function matchBoundedSubclassProposition(proposition, variant, premise, conclusion) {
    if (proposition.id !== 'prop:bounded-class-builder-subclass' ||
        variant.kind !== 'theorem' || builderFormulaKey(premise)) return null;
    const implication = builderSplitBinary(builderTokens(conclusion),'\\to');
    if (!implication) return null;
    const identity = builderSplitBinary(implication[0], '=');
    const subset = builderSplitBinary(implication[1], '\\subseteq');
    if (!identity || !subset) return null;
    const subject = builderClassArgument(identity[0]);
    const otherSubject = builderClassArgument(subset[0]);
    if (!subject || !otherSubject ||
        builderFormulaKey(subject) !== builderFormulaKey(otherSubject)) return null;
    const builder = parseBoundedBuilder(identity[1]);
    if (!builder || builderFormulaKey(builder.container) !== builderFormulaKey(builderJoin(subset[1]))) return null;
    return {bindings:{},order:[0],
      boundedSubclass:{subject,...builder}};
  }
  function boundedSubclassProof(hit, fresh) {
    const {subject,container,term} = hit.boundedSubclass;
    const a = fresh.a || 'a';
    const equality = `${subject}=${term}`;
    const application = `${a}\\in ${term}`;
    return `\\AxiomC{}\n\\RightLabel{\\(1\\)}\n\\UnaryInfC{\\(${equality}\\)}\n` +
      `\\AxiomC{}\n\\RightLabel{\\(2\\)}\n\\UnaryInfC{\\(${a}\\in ${subject}\\)}\n` +
      `\\RightLabel{\\(=\\)-E}\n\\BinaryInfC{\\(${application}\\)}\n` +
      `\\RightLabel{BCB$\\in$-E$_1$}\n\\UnaryInfC{\\(${a}\\in ${container}\\)}\n` +
      `\\RightLabel{\\(\\subseteq\\)-I, \\(2\\)}\n\\UnaryInfC{\\(${subject}\\subseteq ${container}\\)}\n` +
      `\\RightLabel{\\(\\to\\)-I, \\(1\\)}\n\\UnaryInfC{${hit.originalConclusion}}`;
  }
  function parseBuilderMembership(formula) {
    const pair = builderSplitBinary(builderTokens(formula), '\\in');
    if (!pair) return null;
    const witness = builderClassArgument(pair[0]);
    const builder = parseGeneralBuilder(pair[1]);
    return witness && builder ? {witness, ...builder} : null;
  }
  // Ordinary schemata and proposition instances use the SAME matcher.
  // The original one-token unifier is retained as the first, preferred path.
  // A second, narrowly structured path lets free class metavariables denote
  // whole general or bounded class-builder terms, including nested builders.
  // This repairs Set-I, subclass rules and ordinary proposition instances at
  // their common source rather than adding one exception per inference rule.
  const matchRuleWithoutClassTerms = matchRule;

  function classTermAtoms(formula) {
    const tokens = builderTokens(formula);
    const atoms = [];
    for (let i = 0; i < tokens.length;) {
      const named = namedClassTermAt(tokens,i);
      if(named){
        atoms.push({text:named.term,builder:true});
        i+=named.length;
        continue;
      }
      if (tokens[i] !== '\\{') {
        atoms.push({text: tokens[i], builder: false});
        i++;
        continue;
      }
      let depth = 0, end = -1;
      for (let j = i; j < tokens.length; j++) {
        if (tokens[j] === '\\{') depth++;
        else if (tokens[j] === '\\}' && --depth === 0) {
          end = j;
          break;
        }
      }
      if (end < 0) return null;
      const entire = tokens.slice(i, end + 1);
      if (!parseGeneralBuilder(entire) && !parseBoundedBuilder(entire)) {
        // Do not mistake a brace-delimited arbitrary formula for a class term.
        return null;
      }
      atoms.push({text: builderJoin(entire), builder: true});
      i = end + 1;
    }
    return atoms;
  }

  function classTermBindingKey(value) {
    return builderFormulaKey(value);
  }

  function unifyWithClassTerms(schematic, actual, metavariables, bindings) {
    const left = classTermAtoms(schematic);
    const right = classTermAtoms(actual);
    if (!left || !right || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      const expected = left[i], value = right[i];
      if (!expected.builder && metavariables.includes(expected.text)) {
        // Quantifier and uniqueness binders must still be variables. Only
        // FREE term occurrences can be instantiated with builder expressions.
        const previous = i ? left[i - 1].text : '';
        const binderPosition = ['\\forall', '\\exists', '\\forall_S',
          '\\exists_S', '\\Unique'].includes(previous) ||
          (previous === '!' && i > 1 && left[i - 2].text === '\\exists');
        if (binderPosition && (value.builder || !SIMPLE_VAR.test(value.text))) {
          return false;
        }
        if (!value.builder && !SIMPLE_VAR.test(value.text)) return false;
        const assigned = bindings[expected.text];
        if (assigned !== undefined &&
            classTermBindingKey(assigned) !== classTermBindingKey(value.text)) return false;
        bindings[expected.text] = value.text;
      } else if (expected.builder || value.builder) {
        if (!expected.builder || !value.builder ||
            classTermBindingKey(expected.text) !== classTermBindingKey(value.text)) return false;
      } else if (expected.text !== value.text) {
        return false;
      }
    }
    return true;
  }

  matchRule = function matchRuleAllowingClassTerms(rule, premises, conclusion) {
    const ordinary = matchRuleWithoutClassTerms(rule, premises, conclusion);
    if (ordinary || !rule || !Array.isArray(rule.premises) ||
        premises.length !== rule.premises.length || !Array.isArray(rule.vars) ||
        !rule.vars.length) return ordinary;
    // These rules have formula-valued metavariables and dedicated structural
    // matchers; their correct substitutions are not class terms in isolation.
    if (['rule:nc', 'rule:iff-sym', 'rule:and-con'].includes(rule.id)) return null;
    const orders = [premises.map((_, i) => i)];
    if (premises.length === 2) orders.push([1, 0]);
    for (const order of orders) {
      const bindings = Object.create(null);
      const matchedPremises = rule.premises.every((schema, i) =>
        unifyWithClassTerms(schema, premises[order[i]], rule.vars, bindings));
      if (matchedPremises &&
          unifyWithClassTerms(rule.conclusion, conclusion, rule.vars, bindings)) {
        return {bindings, order};
      }
    }
    return null;
  };

  function instantiateBuilderBody(body, binder, witness) {
    // Quantifiers are binders too. Reject potential shadowing/capture until
    // the full binder-aware formula parser is implemented. These checks must
    // not confuse the binder of an *inner class builder* with a quantifier.
    const witnessSymbols = new Set(builderTokens(witness));
    for (let i = 0; i < body.length; ++i) {
      if (['\\forall', '\\exists', '\\forall_S', '\\exists_S', '\\Unique'].includes(body[i])) {
        let j = i + 1;
        if (body[i] === '\\exists' && body[j] === '!') j++;
        if (body[j] === binder || witnessSymbols.has(body[j])) return null;
      }
    }
    function rewrite(tokens) {
      const out = [];
      for (let i = 0; i < tokens.length; ++i) {
        if (tokens[i] !== '\\{') {
          // In the authored bounded-builder rule templates, a bare \\varphi
          // denotes the defining formula in the builder's binder. An actual
          // application uses the syntactically explicit \\varphi[witness/binder].
          // Never rewrite this marker inside a shadowing nested builder.
          if (tokens[i] === '\\varphi') {
            out.push('\\varphi', '[', ...builderTokens(witness), '/', ...builderTokens(binder), ']');
          } else {
            out.push(tokens[i] === binder ? witness : tokens[i]);
          }
          continue;
        }
        // Locate the matching end of this nested builder.
        let depth = 0, end = -1;
        for (let j = i; j < tokens.length; ++j) {
          if (tokens[j] === '\\{') depth++;
          if (tokens[j] === '\\}' && --depth === 0) {end = j; break;}
        }
        if (end < 0) return null;
        const nested = parseGeneralBuilder(tokens.slice(i, end + 1));
        if (!nested) return null;
        if (nested.binder === binder) {
          out.push(...tokens.slice(i, end + 1)); // binder shadows outer binder
        } else {
          if (witnessSymbols.has(nested.binder) && nested.body.includes(binder)) return null;
          const inner = rewrite(nested.body);
          if (!inner) return null;
          out.push('\\{', nested.binder, '\\mid', ...inner, '\\}');
        }
        i = end;
      }
      return out;
    }
    const rewritten = rewrite(body);
    return rewritten && builderJoin(rewritten);
  }
  // The identity rules admit three presentations of a class specification:
  // Real_T(A), forall_S u(u in A <-> Cond_T(u)), and (for an explicit
  // builder) forall_S u(u in A <-> its defining formula at u).
  // These are NOT interchangeable strings: the expansion supplies the
  // necessary definition and logical inferences for each presentation.
  // The bounded notation is an abbreviation for an ordinary class builder.
  // Its realized condition is (x in B and phi), with the original bounded
  // term retained as the name in the displayed Identity/Specification law.
  function definingBuilder(term) {
    const tokens = builderTokens(term);
    const ordinary = parseGeneralBuilder(tokens);
    if (ordinary) return ordinary;
    const bounded = parseBoundedBuilder(tokens);
    if (!bounded) return null;
    const matrix = `(${bounded.binder}\\in ${bounded.container}\\land (${builderJoin(bounded.body)}))`;
    return {...bounded, body: builderTokens(matrix)};
  }
  function identityTerm(tokens) {
    if (tokens.length === 1 && tokens[0] === 'T') return 'T';
    const builder = parseGeneralBuilder(tokens) || parseBoundedBuilder(tokens);
    return builder ? builder.term : null;
  }
  function parseBuilderIdentity(formula) {
    const pair = builderSplitBinary(builderTokens(formula), '=');
    if (!pair) return null;
    const witness = builderClassArgument(pair[0]);
    const term = identityTerm(pair[1]);
    return witness && term ? {witness, term} : null;
  }
  function parseBuilderIndexedPredicate(formula, operator) {
    const tokens = builderStripGrouping(builderTokens(formula));
    if (tokens.length < 6 || tokens[0] !== operator || tokens[1] !== '_') return null;
    let i = 2, subscript;
    if (tokens[i] === '{') {
      let depth = 1, start = ++i;
      for (; i < tokens.length && depth; i++) {
        if (tokens[i] === '{') depth++;
        else if (tokens[i] === '}') depth--;
      }
      if (depth !== 0) return null;
      subscript = tokens.slice(start, i - 1);
    } else {
      subscript = [tokens[i++]];
    }
    const term = identityTerm(subscript);
    if (!term || tokens[i] !== '(' ||
        !builderEncloses(tokens.slice(i), '(', ')')) return null;
    const witness = builderClassArgument(tokens.slice(i + 1, -1));
    return witness ? {witness, term} : null;
  }
  function parseBuilderRealization(formula) {
    return parseBuilderIndexedPredicate(formula, '\\Real');
  }
  function sameBuilderIdentityData(left, right) {
    return !!left && !!right && builderFormulaKey(left.witness) === builderFormulaKey(right.witness) &&
      builderFormulaKey(left.term) === builderFormulaKey(right.term);
  }
  function builderSplitBiconditional(tokens) {
    const data = builderStripGrouping(tokens);
    const opens = {'(': ')', '[': ']', '{': '}', '\\{' : '\\}' };
    const stack = [];
    let split = -1;
    for (let i = 0; i < data.length; i++) {
      const token = data[i];
      if (opens[token]) stack.push(opens[token]);
      else if ([')', ']', '}', '\\}' ].includes(token)) {
        if (stack.pop() !== token) return null;
      } else if (token === '\\leftrightarrow' && !stack.length) {
        if (split !== -1) return null;
        split = i;
      }
    }
    if (stack.length || split < 1 || split >= data.length - 1) return null;
    return [builderStripGrouping(data.slice(0, split)),
            builderStripGrouping(data.slice(split + 1))];
  }
  function parseBuilderSpecification(formula, identity) {
    const tokens = builderStripGrouping(builderTokens(formula));
    // Be tolerant of either tokenizer spelling for the restricted quantifier.
    const prefix = tokens[0] === '\\forall_S' ? 1 :
      tokens[0] === '\\forall' && tokens[1] === '_' && tokens[2] === 'S' ? 3 : 0;
    if (!prefix || !BINDER_VAR.test(tokens[prefix] || '')) return null;
    const binder = tokens[prefix];
    if (builderTokens(identity.witness).includes(binder)) return null;
    // The specification variable is allowed to be the builder's own bound
    // variable. In A={x|phi(x)}, the x inside that general builder is bound,
    // not a free parameter that the specification quantifier can capture.
    // For other variables (and bounded builders, whose domain may contain
    // parameters) retain the conservative rejection of possible capture.
    const general = parseGeneralBuilder(builderTokens(identity.term));
    if (builderTokens(identity.term).includes(binder) && general?.binder!==binder) return null;
    const pair = builderSplitBiconditional(tokens.slice(prefix + 1));
    const membership = pair && builderSplitBinary(pair[0], '\\in');
    if (!membership || membership[0].length !== 1 ||
        membership[0][0] !== binder ||
        builderFormulaKey(builderJoin(membership[1])) !==
          builderFormulaKey(identity.witness)) return null;
    const rhs = builderJoin(pair[1]);
    const cond = parseBuilderIndexedPredicate(rhs, '\\Cond');
    if (cond && cond.witness === binder &&
        builderFormulaKey(cond.term) === builderFormulaKey(identity.term)) {
      return {kind: 'cond', binder};
    }
    const builder = definingBuilder(identity.term);
    if (!builder) return null;  // A schematic T has no visible defining formula.
    const instance = instantiateBuilderBody(builder.body, builder.binder, binder);
    if (instance === null || builderFormulaKey(rhs) !== builderFormulaKey(instance)) return null;
    return {kind: 'articulated', binder};
  }
  function parseBuilderIdentityCondition(formula, identity) {
    const real = parseBuilderRealization(formula);
    if (sameBuilderIdentityData(identity, real)) return {kind: 'real'};
    return parseBuilderSpecification(formula, identity);
  }
  function matchBuilderApplication(rule, branches, conclusion) {
    if (rule.mode === 'identity-i' || rule.mode === 'identity-e') {
      if (branches.length !== 1) return null;
      const identity = parseBuilderIdentity(rule.mode === 'identity-i'
        ? conclusion : branches[0].formula);
      if (!identity) return null;
      const specification = parseBuilderIdentityCondition(rule.mode === 'identity-i'
        ? branches[0].formula : conclusion, identity);
      return specification
        ? {bindings: {}, order: [0], builder: {...identity, specification}} : null;
    }
    const isIntro = rule.mode === 'membership-i';
    if (!['membership-i', 'membership-e'].includes(rule.mode) ||
        branches.length !== (isIntro ? 2 : 1)) return null;
    const parsed = parseBuilderMembership(isIntro ? conclusion : branches[0].formula);
    if (!parsed) return null;
    const instance = instantiateBuilderBody(parsed.body, parsed.binder, parsed.witness);
    if (instance === null) return null;
    if (isIntro) {
      const orders = [[0,1], [1,0]];
      for (const order of orders) {
        if (builderFormulaKey(branches[order[0]].formula) === builderFormulaKey(`\\Set(${parsed.witness})`) &&
            builderFormulaKey(branches[order[1]].formula) === builderFormulaKey(instance)) {
          return {bindings: {}, order, builder: {...parsed, instance}};
        }
      }
      return null;
    }
    return builderFormulaKey(conclusion) === builderFormulaKey(instance)
      ? {bindings: {}, order: [0], builder: {...parsed, instance}} : null;
  }

  // Schematic class-term laws are indexed like ordinary propositions, but
  // their T argument denotes a whole admitted class term, not one letter.
  // Recognize only the two declared law shapes. This is not general formula
  // matching; every occurrence of the term must agree syntactically.
  // Match current explicit builder-law schemata. The defining body is a
  // formula, not a one-letter term binding. Check every occurrence.
  function matchExplicitBuilderLaw(proposition, variant, premise, conclusion) {
    if(variant.kind!=='theorem'||builderFormulaKey(premise))return null;
    const membership=proposition.id==='prop:class-builder-membership-law';
    const restricted=proposition.id==='prop:class-builder-restricted-membership-specification';
    if(!membership&&!restricted)return null;
    if(!variant.conclusion.includes('\\varphi')||!variant.template.includes('\\{\\xi\\mid\\varphi\\}'))return null;
    let tokens=builderStripGrouping(builderTokens(conclusion)), binder=null;
    if(restricted){
      const offset=tokens[0]==='\\forall_S'?1:
        tokens[0]==='\\forall'&&tokens[1]==='_'&&tokens[2]==='S'?3:0;
      if(!offset||!BINDER_VAR.test(tokens[offset]||''))return null;
      binder=tokens[offset];tokens=tokens.slice(offset+1);
    }
    const pair=builderSplitBiconditional(tokens);
    if(!pair)return null;
    const data=parseBuilderMembership(builderJoin(pair[0]));
    if(!data)return null;
    if(restricted&&(data.witness!==binder||
       (builderTokens(data.term).includes(binder)&&data.binder!==binder)))return null;
    const instance=instantiateBuilderBody(data.body,data.binder,data.witness);
    if(instance===null)return null;
    if(membership){
      const rhs=builderSplitBinary(pair[1],'\\land');
      if(!rhs||builderFormulaKey(builderJoin(rhs[0]))!==builderFormulaKey('\\Set('+data.witness+')')||
         builderFormulaKey(builderJoin(rhs[1]))!==builderFormulaKey(instance))return null;
    }else if(builderFormulaKey(builderJoin(pair[1]))!==builderFormulaKey(instance))return null;
    return {bindings:membership?{a:data.witness}:{u:binder},order:[0],explicitBuilderLaw:data};
  }

  function matchClassTermLawInstance(proposition, variant, premise, conclusion) {
    const kind = proposition.id === 'prop:class-builder-membership-law'
      ? {op: '\\in', condition: 'Cond', variable: 'a'}
      : proposition.id === 'prop:class-builder-identity-law'
        ? {op: '=', condition: 'Real', variable: 'A'} : null;
    if (!kind) return null;
    function atomic(termFormula) {
      const pair = builderSplitBinary(builderTokens(termFormula), kind.op);
      if (!pair) return null;
      const witness = builderClassArgument(pair[0]);
      const termTokens = pair[1];
      if (!((termTokens.length === 1 && BINDER_VAR.test(termTokens[0])) ||
            parseGeneralBuilder(termTokens) || parseBoundedBuilder(termTokens))) return null;
      return witness ? {witness, term: builderJoin(termTokens)} : null;
    }
    function condition(data) {
      return `\\${kind.condition}_{${data.term}}(${data.witness})`;
    }
    function sameCondition(actual, data) {
      const compact = builderFormulaKey(actual);
      return compact === builderFormulaKey(condition(data)) ||
        compact === builderFormulaKey(`\\${kind.condition}_${data.term}(${data.witness})`);
    }
    let instance;
    if (variant.kind === 'theorem' && !builderFormulaKey(premise)) {
      const tokens = builderStripGrouping(builderTokens(conclusion));
      let depth = 0, split = -1;
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (['(', '[', '{', '\\{'].includes(token)) depth++;
        else if ([')', ']', '}', '\\}'].includes(token)) depth--;
        if (depth === 0 && token === '\\leftrightarrow') {
          if (split !== -1) return null;
          split = i;
        }
        if (depth < 0) return null;
      }
      if (split < 0 || depth !== 0) return null;
      const lhs = atomic(builderJoin(builderStripGrouping(tokens.slice(0,split))));
      if (!lhs || !sameCondition(builderJoin(builderStripGrouping(tokens.slice(split+1))),lhs)) return null;
      instance = lhs;
    } else if (variant.kind === 'direction') {
      const membershipOnLeft = !variant.premises[0].includes(`\\${kind.condition}`);
      instance = atomic(membershipOnLeft ? premise : conclusion);
      if (!instance || !sameCondition(membershipOnLeft ? conclusion : premise,instance)) return null;
    } else return null;
    return {bindings: {[kind.variable]: instance.witness, T: instance.term}, order: [0]};
  }

  function restrictedLabel(rule, actual) {
    const s = normalizeRuleLabel(actual);
    const quantifier = rule.mode.startsWith('forall') ? '\\forall_S' : '\\exists_S';
    const op = rule.mode.endsWith('-i') ? 'I' : 'E';
    const head = `${quantifier}-${op}`;
    if (rule.mode === 'forall-e' || rule.mode === 'exists-i') {
      return s === head ? {tag: null} : null;
    }
    if (!s.startsWith(head + ',')) return null;
    const tail = s.slice(head.length + 1);
    if (rule.mode === 'forall-i') {
      return /^[1-9]\d*$/.test(tail) ? {tag: tail} : null;
    }
    const match = tail.match(/^([1-9]\d*),([1-9]\d*)$/);
    return match && match[1] !== match[2]
      ? {tag: null, n: match[1], m: match[2]} : null;
  }

  function tagIsDischargedWithin(source, tag) {
    const labels = /\\(?:RightLabel|RL)\b/g;
    let match;
    while ((match = labels.exec(source))) {
      const arg = braced(source, labels.lastIndex);
      if (!arg) return true;
      labels.lastIndex = arg.end;
      if (normalizeRuleLabel(arg.content).includes(',') && labelNumbers(arg.content).includes(tag)) {
        return true;
      }
    }
    return false;
  }

  // Treat the author's explicit substitution notation phi[zeta/xi] as an
  // instance of schematic phi under the restricted quantifier. This is a
  // *matching* convention only: the rendered conclusion stays as authored.
  // Ordinary literal instances remain the first, preferred case.
  function restrictedUniversalInstance(matrix, binder, witness, conclusion) {
    const literal = instantiatedMatrix(matrix, binder, witness);
    if (literal === null) return null;
    if (formulaKey(literal) === formulaKey(conclusion)) return literal;

    // \bigl(...\bigr) and similar TeX sizes do not affect logical formulas.
    const withoutSizes = text => text.replace(
      /\\(?:biggl|biggr|Biggl|Biggr|bigl|bigr|Bigl|Bigr|big|Big|bigg|Bigg|left|right|middle)\b/g,
      ''
    );
    let found = false;
    let mismatched = false;
    const annotated = bareMath(conclusion).replace(
      /\\(varphi|phi|psi|chi|theta)\s*\[\s*(\\[A-Za-z]+|[A-Za-z](?:_\{?[0-9]+\}?)?)\s*\/\s*(\\[A-Za-z]+|[A-Za-z](?:_\{?[0-9]+\}?)?)\s*\]/g,
      (whole, variable, to, from) => {
        if (to !== witness || from !== binder) {
          mismatched = true;
          return whole;
        }
        found = true;
        return `\\${variable}`;
      }
    );
    if (!found || mismatched ||
        formulaKey(withoutSizes(literal)) !== formulaKey(withoutSizes(annotated))) {
      return null;
    }
    return bareMath(conclusion);
  }

  // The eigenvariable condition concerns FREE occurrences in still-open
  // assumptions, not every textual mention of the variable. In particular,
  // \forall_S x (...x...) does not contain a free x. This lightweight scope
  // scan is only for matching authored restricted introductions; it is not a
  // general formula validator. Unrecognized syntax conservatively fails.
  function restrictedHasFreeVariable(formula, variable) {
    const tokens = forallStarTokens(formula);
    const opening = {'(': ')', '[': ']', '{': '}', '\\{': '\\}'};
    const closings = new Set(Object.values(opening));
    const stack = [];
    const enclosing = [];
    const matching = new Map();
    for (let i = 0; i < tokens.length; ++i) {
      enclosing[i] = stack.length ? stack[stack.length - 1].at : null;
      if (opening[tokens[i]]) stack.push({at: i, close: opening[tokens[i]]});
      else if (closings.has(tokens[i])) {
        const last = stack.pop();
        if (!last || last.close !== tokens[i]) return null;
        matching.set(last.at, i);
      }
    }
    if (stack.length) return null;

    const binderIndices = new Set();
    const boundRanges = [];
    for (let i = 0; i < tokens.length; ++i) {
      if (!['\\forall', '\\exists', '\\forall_S', '\\exists_S', '\\Unique'].includes(tokens[i])) continue;
      let j = i + 1;
      if (tokens[i] === '\\exists' && tokens[j] === '!') j++;
      if (!BINDER_VAR.test(tokens[j] || '')) return null;
      binderIndices.add(j);
      if (tokens[j] !== variable) continue;
      const scopeAt = j + 1;
      // A parenthesized matrix ends at its matching delimiter. Otherwise
      // the matrix continues to the end of the enclosing formula group.
      const end = matching.has(scopeAt)
        ? matching.get(scopeAt) + 1
        : enclosing[i] !== null ? matching.get(enclosing[i]) : tokens.length;
      if (end === undefined || end <= scopeAt) return null;
      boundRanges.push([scopeAt, end]);
    }
    for (let i = 0; i < tokens.length; ++i) {
      if (tokens[i] !== variable || binderIndices.has(i)) continue;
      if (!boundRanges.some(([a, b]) => a <= i && i < b)) return true;
    }
    return false;
  }

  function setClassTerm(formula) {
    const tokens = builderTokens(formula);
    if (tokens[0] !== '\\Set' || tokens[1] !== '(' ||
        !builderEncloses(tokens.slice(1), '(', ')')) return null;
    return builderClassArgument(tokens.slice(2, -1));
  }
  const instantiatedMatrixForVariables = instantiatedMatrix;
  instantiatedMatrix = function instantiatedMatrixWithClassTerms(body, binder, witness) {
    if (SIMPLE_VAR.test(witness)) return instantiatedMatrixForVariables(body, binder, witness);
    const tokens = builderTokens(witness);
    if (!parseGeneralBuilder(tokens) && !parseBoundedBuilder(tokens)) return null;
    // Reject even potential capture under nested quantifiers and builders.
    // This is conservative, rather than altering the author's proof.
    const bodyTokens = builderTokens(body);
    const symbols = new Set(tokens);
    for (let i = 0; i < bodyTokens.length; i++) {
      if (['\\forall', '\\exists', '\\forall_S', '\\exists_S', '\\Unique'].includes(bodyTokens[i])) {
        let j = i + 1;
        if (bodyTokens[i] === '\\exists' && bodyTokens[j] === '!') j++;
        if (bodyTokens[j] === binder || symbols.has(bodyTokens[j])) return null;
      }
      if (bodyTokens[i] === '\\{' && BINDER_VAR.test(bodyTokens[i+1] || '') &&
          (bodyTokens[i+1] === binder || symbols.has(bodyTokens[i+1]))) return null;
    }
    try { return substituteFormula(body, {[binder]: witness}); }
    catch { return null; }
  };

  function matchRestrictedApplication(rule, branches, conclusion, labelInfo, source) {
    const mode = rule.mode;
    const arity = mode === 'forall-i' ? 1 : 2;
    if (branches.length !== arity) return null;
    const orders = arity === 1 ? [[0]] : [[0, 1], [1, 0]];
    const check = (tag, leaves, expected, witness) => {
      if (!leaves?.some(leaf => leaf.tag === tag)) return false;
      return leaves.every(leaf => {
        if (leaf.tag === tag) return formulaKey(leaf.formula) === formulaKey(expected);
        // A quantified occurrence is not an open eigenvariable occurrence.
        return restrictedHasFreeVariable(leaf.formula, witness) === false;
      });
    };
    for (const order of orders) {
      const first = branches[order[0]], second = branches[order[1]];
      if (mode === 'forall-e') {
        const q = restrictedQuantifier(first.formula, 'forall');
        const witness = second && setClassTerm(second.formula);
        if (!q || !witness) continue;
        const instance = restrictedUniversalInstance(q.body, q.binder, witness, conclusion);
        if (instance === null) continue;
        return {bindings: {}, order, restricted: {q, witness, instance}};
      }
      if (mode === 'exists-i') {
        const q = restrictedQuantifier(conclusion, 'exists');
        const witness = setClassTerm(first.formula);
        if (!q || !witness || !second) continue;
        const instance = instantiatedMatrix(q.body, q.binder, witness);
        if (instance === null || formulaKey(instance) !== formulaKey(second.formula)) continue;
        return {bindings: {}, order, restricted: {q, witness, instance}};
      }
      if (mode === 'forall-i') {
        const q = restrictedQuantifier(conclusion, 'forall');
        if (!q || !labelInfo.tag) continue;
        const branchSource = source.slice(first.start, first.end);
        if (/\\(?:vdots|cdots|ldots)\b/.test(branchSource) ||
            tagIsDischargedWithin(branchSource, labelInfo.tag)) continue;
        // This reconstructs the UNDISCHARGED assumptions at the root of
        // the premise. Counting historical leaves would incorrectly reject
        // inner assumptions already discharged by ->-I or other rules.
        const leaves = forallStarDependencies(branchSource);
        const possible = leaves?.filter(leaf => leaf.tag === labelInfo.tag).map(leaf => setVariable(leaf.formula));
        const witness = possible?.[0];
        if (!witness || possible.some(item => item !== witness) ||
            (witness !== q.binder &&
             restrictedHasFreeVariable(q.body, witness) !== false)) continue;
        const instance = instantiatedMatrix(q.body, q.binder, witness);
        if (instance === null || formulaKey(instance) !== formulaKey(first.formula) ||
            !check(labelInfo.tag, leaves, `\\(\\Set(${witness})\\)`, witness)) continue;
        return {bindings: {}, order, restricted: {q, witness, instance, tag: labelInfo.tag}};
      }
      if (mode === 'exists-e') {
        const q = restrictedQuantifier(first.formula, 'exists');
        if (!q || !second || !labelInfo.n || !labelInfo.m ||
            formulaKey(second.formula) !== formulaKey(conclusion)) continue;
        const majorSource = source.slice(first.start, first.end);
        const minorSource = source.slice(second.start, second.end);
        if (/\\(?:vdots|cdots|ldots)\b/.test(minorSource) ||
            tagIsDischargedWithin(minorSource, labelInfo.n) ||
            tagIsDischargedWithin(minorSource, labelInfo.m)) continue;
        const minorLeaves = openAssumptions(minorSource);
        const majorLeaves = openAssumptions(majorSource);
        const taggedSet = minorLeaves?.filter(leaf => leaf.tag === labelInfo.n);
        const witnesses = taggedSet?.map(leaf => setVariable(leaf.formula));
        const witness = witnesses?.[0];
        if (!witness || !witnesses.length || witnesses.some(v => v !== witness) ||
            appearsVariable(q.body, witness) || appearsVariable(conclusion, witness)) continue;
        const instance = instantiatedMatrix(q.body, q.binder, witness);
        if (instance === null || !minorLeaves || !minorLeaves.some(l => l.tag === labelInfo.m) ||
            !minorLeaves.every(l => l.tag === labelInfo.n ?
              formulaKey(l.formula) === formulaKey(`\\(\\Set(${witness})\\)`) :
              l.tag === labelInfo.m ? formulaKey(l.formula) === formulaKey(instance) :
              !appearsVariable(l.formula, witness)) ||
            !majorLeaves || majorLeaves.some(leaf => appearsVariable(leaf.formula, witness))) continue;
        // Both discharged tags must occur, and every leaf bearing one must
        // represent its specified assumption (never an unrelated formula).
        return {bindings: {}, order, restricted: {q, witness, instance,
          n: labelInfo.n, m: labelInfo.m}};
      }
    }
    return null;
  }

  function replaceRestrictedAssumptions(minor, data) {
    const cmd = /\\(AxiomC|RightLabel|RL|UnaryInfC)\b/g;
    const calls = [];
    let match;
    while ((match = cmd.exec(minor))) {
      const arg = braced(minor, cmd.lastIndex);
      if (!arg) throw new Error('Malformed assumption line');
      calls.push({name: match[1], arg: arg.content, start: match.index, end: arg.end});
      cmd.lastIndex = arg.end;
    }
    const conjunct = `\\(\\Set(${data.witness})\\land (${stripMatrixParens(data.instance)})\\)`;
    const changes = [];
    const counts = {[data.n]: 0, [data.m]: 0};
    for (let i = 0; i + 2 < calls.length; i++) {
      const a = calls[i], b = calls[i+1], c = calls[i+2];
      if (a.name !== 'AxiomC' || formulaKey(a.arg) ||
          !['RightLabel','RL'].includes(b.name) || c.name !== 'UnaryInfC') continue;
      const tag = bareMath(b.arg).trim();
      if (tag !== data.n && tag !== data.m) continue;
      const expected = tag === data.n ? `\\Set(${data.witness})` : data.instance;
      if (formulaKey(c.arg) !== formulaKey(expected)) throw new Error('Incorrect discharged minor assumption');
      counts[tag]++;
      changes.push([a.start, c.end,
        `\\AxiomC{}\n\\RightLabel{@@PE_LOCAL_k@@}\n\\UnaryInfC{${conjunct}}\n` +
        `\\RightLabel{\\(\\land\\)-E}\n\\UnaryInfC{${c.arg}}`]);
      i += 2;
    }
    if (!counts[data.n] || !counts[data.m]) throw new Error('Missing restricted existential assumptions');
    for (const [start, end, value] of changes.reverse()) {
      minor = minor.slice(0, start) + value + minor.slice(end);
    }
    return minor;
  }

  function stripMatrixParens(source) {
    let s = source.trim();
    while (balancedOuterParen(s)) s = s.slice(1, -1).trim();
    return s;
  }

  // The restricted-rule expansions are reconstructed for each concrete
  // quantifier instance, but their definitional justification is authored in
  // the registry template. Reuse its already-resolved reference (including
  // the link and number) rather than displaying an anonymous "Def.".
  function restrictedDefinitionLabel(rule) {
    const source = rule?.template || '';
    const labels = /\\(?:RightLabel|RL)\b/g;
    let match;
    while ((match = labels.exec(source))) {
      const arg = braced(source, labels.lastIndex);
      if (!arg) break;
      labels.lastIndex = arg.end;
      const value = arg.content.trim();
      if (/^D\s*\\(?:href|ref)\b/.test(value)) return value;
    }
    throw new Error(`Missing numbered definition citation for ${rule?.id || 'restricted rule'}`);
  }

  // Render a complete tree using only ordinary inference rules and cited
  // definitions. Formulas are supplied without their outer \(...\) wrappers.
  const cbMath = formula => `\\(${formula}\\)`;
  const cbAxiom = () => '\\AxiomC{}';
  const cbAssume = (formula, tag) =>
    `\\AxiomC{}\n\\RightLabel{@@PE_LOCAL_${tag}@@}\n\\UnaryInfC{${cbMath(formula)}}`;
  const cbUnary = (tree, label, formula, definition = false) =>
    `${tree}\n\\RightLabel{${label}}${definition ? '\n\\dashedLine' : ''}\n` +
    `\\UnaryInfC{${cbMath(formula)}}`;
  const cbBinary = (left, right, label, formula) =>
    `${left}\n${right}\n\\RightLabel{${label}}\n\\BinaryInfC{${cbMath(formula)}}`;
  const cbLabel = {
    iffE: '\\(\\leftrightarrow\\)-E', iffI: '\\(\\leftrightarrow\\)-I',
    impE: '\\(\\to\\)-E', andI: '\\(\\land\\)-I', andE: '\\(\\land\\)-E',
    forallE: '\\(\\forall_S\\)-E'
  };
  const cbIntro = tag => `\\(\\to\\)-I, @@PE_LOCAL_${tag}@@`;
  const cbForallIntro = tag => `\\(\\forall_S\\)-I, @@PE_LOCAL_${tag}@@`;

  function cbFreshVariable(source, term) {
    const used = new Set(builderTokens(source + ' ' + term));
    return ['u', 'v', 'w', 'x', 'y', 'z', 'a', 'b', 'c', 't', 's', 'r']
      .find(variable => !used.has(variable)) || null;
  }

  // Derive E -> E' from sethood, where E is one of
  //   a in A <-> phi(a),      a in A <-> Cond_T(a)
  // and E' is the other. The E assumption is used twice but discharged
  // once; this avoids duplicating the reader's original proof subtree.
  function cbConditionEquivalence(data, variable, toCanonical, conditionLabel) {
    const {witness, term} = data;
    const builder = definingBuilder(term);
    if (!builder) throw new Error('Articulated identity needs a concrete class-builder term');
    const phi = instantiateBuilderBody(builder.body, builder.binder, variable);
    if (phi === null) throw new Error('Unsafe substitution in articulated identity');
    const atom = `${variable}\\in ${witness}`;
    const cond = `\\Cond_{${term}}(${variable})`;
    const set = `\\Set(${variable})`;
    const conjunction = `${set}\\land (${phi})`;
    const before = `${atom}\\leftrightarrow ${toCanonical ? phi : cond}`;
    const after = `${atom}\\leftrightarrow ${toCanonical ? cond : phi}`;
    const E = () => cbAssume(before, 'cb_equiv');
    const S = () => cbAssume(set, 'cb_set');
    let forward, backward;
    if (toCanonical) {
      // From a in A derive phi(a), and combine it with sethood to obtain Cond.
      const p = cbBinary(E(), cbAssume(atom, 'cb_left'), cbLabel.iffE, phi);
      const conj = cbBinary(S(), p, cbLabel.andI, conjunction);
      const c = cbUnary(conj, conditionLabel, cond, true);
      forward = cbUnary(c, cbIntro('cb_left'), `${atom}\\to ${cond}`);
      // From Cond extract phi and use E to obtain membership in A.
      const def = cbUnary(cbAssume(cond, 'cb_right'), conditionLabel, conjunction, true);
      const pp = cbUnary(def, cbLabel.andE, phi);
      const aa = cbBinary(E(), pp, cbLabel.iffE, atom);
      backward = cbUnary(aa, cbIntro('cb_right'), `${cond}\\to ${atom}`);
    } else {
      // From membership obtain Cond, and hence its defining condition.
      const c = cbBinary(E(), cbAssume(atom, 'cb_left'), cbLabel.iffE, cond);
      const def = cbUnary(c, conditionLabel, conjunction, true);
      const pp = cbUnary(def, cbLabel.andE, phi);
      forward = cbUnary(pp, cbIntro('cb_left'), `${atom}\\to ${phi}`);
      // From phi and the temporary sethood assumption obtain Cond, then a in A.
      const conj = cbBinary(S(), cbAssume(phi, 'cb_right'), cbLabel.andI, conjunction);
      const cc = cbUnary(conj, conditionLabel, cond, true);
      const aa = cbBinary(E(), cc, cbLabel.iffE, atom);
      backward = cbUnary(aa, cbIntro('cb_right'), `${phi}\\to ${atom}`);
    }
    const both = cbBinary(forward, backward, cbLabel.iffI, after);
    return {before, after, theorem: cbUnary(both, cbIntro('cb_equiv'),
      `(${before})\\to (${after})`)};
  }

  function builderIdentityTemplate(hit) {
    const {witness, term, specification} = hit.builder;
    const intro = hit.rule.mode === 'identity-i';
    const law = hit.rule.lawLabel;
    const realizationDef = hit.rule.realizationDefinitionLabel;
    const conditionDef = hit.rule.conditionDefinitionLabel;
    // The current chapter has *two directional* defining implications:
    // Identification (specification -> identity) and Specification
    // (identity -> specification). Never fabricate a biconditional from D.
    // Retain the conversion routes for Real_T and Cond_T applications.
    if (hit.rule.directIdentityPrinciple && law?.startsWith('D')) {
      const builder = definingBuilder(term);
      if (!builder) throw new Error('Directional identity principle needs a concrete class-builder term');
      const original = bareMath(hit.originalConclusion);
      const identity = `${witness}=${term}`;
      const variable = specification.kind === 'real'
        ? cbFreshVariable(hit.premiseSources[0], `${term} ${witness}`)
        : specification.kind === 'cond' && intro
          ? cbFreshVariable(hit.premiseSources[0], `${term} ${witness}`)
          : specification.binder;
      if (!variable) throw new Error('No safe variable for identity principle');
      const instance = instantiateBuilderBody(builder.body, builder.binder, variable);
      if (instance === null) throw new Error('Unsafe substitution in identity principle');
      const quantified = `\\forall_S ${variable} (${variable}\\in ${witness}\\leftrightarrow ${instance})`;
      const implication = intro
        ? `${quantified}\\to ${identity}`
        : `${identity}\\to ${quantified}`;
      const principle = cbUnary(cbAxiom(), law, implication);
      if (specification.kind === 'articulated') {
        return cbBinary(principle, '@@PE_PREMISE_0@@', cbLabel.impE, original);
      }
      if (specification.kind === 'real') {
        if (!realizationDef?.startsWith('D')) {
          throw new Error('Missing realization definition citation');
        }
        if (intro) {
          const expanded = cbUnary('@@PE_PREMISE_0@@', realizationDef,
            quantified, true);
          return cbBinary(principle, expanded, cbLabel.impE, original);
        }
        const expanded = cbBinary(principle, '@@PE_PREMISE_0@@',
          cbLabel.impE, quantified);
        return cbUnary(expanded, realizationDef, original, true);
      }
      if (specification.kind === 'cond') {
        if (!conditionDef?.startsWith('D')) {
          throw new Error('Missing canonical membership definition citation');
        }
        if (intro) {
          // Cond_T -> the actual defining condition, under a fresh
          // restricted-quantifier witness and a discharged set assumption.
          const evidence = cbConditionEquivalence(hit.builder, variable,
            false, conditionDef);
          const matrix = cbBinary('@@PE_PREMISE_0@@',
            cbAssume(`\\Set(${variable})`, 'cb_set'),
            cbLabel.forallE, evidence.before);
          const converted = cbBinary(matrix, evidence.theorem,
            cbLabel.impE, evidence.after);
          const specified = cbUnary(converted, cbForallIntro('cb_set'),
            quantified);
          return cbBinary(principle, specified, cbLabel.impE, original);
        }
        // First derive a conditional from a *temporary* identity
        // assumption. This protects forall_S introduction even when the
        // authored identity proof has additional open assumptions.
        const assumedIdentity = cbAssume(identity, 'cb_identity');
        const specified = cbBinary(principle, assumedIdentity,
          cbLabel.impE, quantified);
        const evidence = cbConditionEquivalence(hit.builder, variable,
          true, conditionDef);
        const matrix = cbBinary(specified,
          cbAssume(`\\Set(${variable})`, 'cb_set'),
          cbLabel.forallE, evidence.before);
        const converted = cbBinary(matrix, evidence.theorem,
          cbLabel.impE, evidence.after);
        const condQuant = cbUnary(converted, cbForallIntro('cb_set'),
          original);
        const conditional = cbUnary(condQuant, cbIntro('cb_identity'),
          `(${identity})\\to (${original})`);
        return cbBinary(conditional, '@@PE_PREMISE_0@@',
          cbLabel.impE, original);
      }
      throw new Error('Unsupported identity specification presentation');
    }
    if (!law || !(law.startsWith('P') || law.startsWith('D'))) {
      throw new Error('Missing Identity Law/Principle citation');
    }
    if (specification.kind !== 'real' && !realizationDef?.startsWith('D')) {
      throw new Error('Missing realization definition citation');
    }
    if (specification.kind === 'articulated' && !conditionDef?.startsWith('D')) {
      throw new Error('Missing canonical membership definition citation');
    }
    const identity = `${witness}=${term}`;
    const real = `\\Real_{${term}}(${witness})`;
    const lawTree = cbUnary(cbAxiom(), law, `${identity}\\leftrightarrow ${real}`);
    let result;
    if (intro) {
      let premise = '@@PE_PREMISE_0@@';
      if (specification.kind === 'cond') {
        premise = cbUnary(premise, realizationDef, real, true);
      } else if (specification.kind === 'articulated') {
        const variable = cbFreshVariable(hit.premiseSources[0], term);
        if (!variable) throw new Error('No safe fresh variable for identity introduction');
        const evidence = cbConditionEquivalence(hit.builder, variable, true, conditionDef);
        const matrix = cbBinary(premise, cbAssume(`\\Set(${variable})`, 'cb_set'),
          cbLabel.forallE, evidence.before);
        const converted = cbBinary(matrix, evidence.theorem, cbLabel.impE, evidence.after);
        const canon = cbUnary(converted, cbForallIntro('cb_set'),
          `\\forall_S ${variable} (${evidence.after})`);
        premise = cbUnary(canon, realizationDef, real, true);
      }
      result = cbBinary(lawTree, premise, cbLabel.iffE,
        bareMath(hit.originalConclusion));
    } else {
      const realTree = cbBinary(lawTree, '@@PE_PREMISE_0@@', cbLabel.iffE, real);
      if (specification.kind === 'real') {
        // Preserve the exact typography of the user's original conclusion.
        result = cbBinary(lawTree, '@@PE_PREMISE_0@@', cbLabel.iffE,
          bareMath(hit.originalConclusion));
      } else if (specification.kind === 'cond') {
        result = cbUnary(realTree, realizationDef,
          bareMath(hit.originalConclusion), true);
      } else {
        // Construct the universally quantified consequence from a temporary
        // equality assumption FIRST, then apply it to the actual proof. This
        // is necessary: the chosen binder may occur free in open assumptions
        // of the author's proof of equality.
        const variable = specification.binder;
        const scopedReal = cbBinary(lawTree, cbAssume(identity, 'cb_identity'),
          cbLabel.iffE, real);
        const evidence = cbConditionEquivalence(hit.builder, variable, false, conditionDef);
        const canonical = cbUnary(scopedReal, realizationDef,
          `\\forall_S ${variable} (${evidence.before})`, true);
        const matrix = cbBinary(canonical, cbAssume(`\\Set(${variable})`, 'cb_set'),
          cbLabel.forallE, evidence.before);
        const converted = cbBinary(matrix, evidence.theorem, cbLabel.impE, evidence.after);
        const specified = bareMath(hit.originalConclusion);
        const quantified = cbUnary(converted, cbForallIntro('cb_set'), specified);
        const conditional = cbUnary(quantified, cbIntro('cb_identity'),
          `(${identity})\\to (${specified})`);
        result = cbBinary(conditional, '@@PE_PREMISE_0@@', cbLabel.impE, specified);
      }
    }
    return result;
  }

  function boundedBuilderTemplate(hit) {
    const {witness, term, instance, container, binder, body} = hit.builder;
    const mode = hit.rule.mode;
    const unfolded = `\\{${binder}\\mid(${binder}\\in ${container}\\land ${builderJoin(body)})\\}`;
    const expandedBody = instantiateBuilderBody(
      builderTokens(`(${binder}\\in ${container}\\land ${builderJoin(body)})`),
      binder, witness);
    if (expandedBody === null) throw new Error('Unsafe bounded class-builder substitution');
    const conjunction = `\\(${expandedBody}\\)`;
    const intro = mode === 'bounded-i';
    const selected = intro ? hit.originalConclusion : `\\(${witness}\\in ${term}\\)`;
    if (intro) {
      return `@@PE_PREMISE_0@@\n\\RightLabel{Set-I}\n\\UnaryInfC{\\(\\Set(${witness})\\)}\n` +
        `@@PE_PREMISE_0@@\n@@PE_PREMISE_1@@\n\\RightLabel{\\(\\land\\)-I}\n` +
        `\\BinaryInfC{${conjunction}}\n` +
        `\\RightLabel{CB$\\in$-I}\n` +
        `\\BinaryInfC{\\(${witness}\\in ${unfolded}\\)}\n` +
        `\\RightLabel{${hit.rule.definitionLabel}}\n\\dashedLine\n` +
        `\\UnaryInfC{${hit.originalConclusion}}`;
    }
    return `@@PE_PREMISE_0@@\n` +
      `\\RightLabel{${hit.rule.definitionLabel}}\n\\dashedLine\n` +
      `\\UnaryInfC{\\(${witness}\\in ${unfolded}\\)}\n` +
      `\\RightLabel{CB$\\in$-E}\n` +
      `\\UnaryInfC{${conjunction}}\n` +
      `\\RightLabel{\\(\\land\\)-E}\n\\UnaryInfC{${hit.originalConclusion}}`;
  }
  function builderTemplate(hit) {
    if (hit.rule.mode.startsWith('bounded-')) return boundedBuilderTemplate(hit);
    const {witness, term, instance} = hit.builder;
    const mode = hit.rule.mode;
    const definition = hit.rule.definitionLabel;
    const law = hit.rule.lawLabel;
    if (mode === 'identity-i' || mode === 'identity-e') {
      return builderIdentityTemplate(hit);
    }
    if (!law?.startsWith('P')) {
      throw new Error('Class-builder membership rule needs its Membership Law citation');
    }
    const membership = `${witness}\\in ${term}`;
    const conjunction = `\\(\\Set(${witness})\\land (${instance})\\)`;
    // In the main chapter the law already states a direct conjunction.
    // Preserve the old Cond_T-mediated expansion when the author supplied
    // an actual definition step (used by legacy proofs and the appendix).
    if (!definition) {
      const equivalence = `\\(${membership}\\leftrightarrow(\\Set(${witness})\\land (${instance}))\\)`;
      if (mode === 'membership-i') {
        return `@@PE_PREMISE_0@@\n@@PE_PREMISE_1@@\n` +
          `\\RightLabel{\\(\\land\\)-I}\n\\BinaryInfC{${conjunction}}\n` +
          `\\AxiomC{}\n\\RightLabel{${law}}\n\\UnaryInfC{${equivalence}}\n` +
          `\\RightLabel{\\(\\leftrightarrow\\)-E}\n` +
          `\\BinaryInfC{${hit.originalConclusion}}`;
      }
      if (mode === 'membership-e') {
        return `\\AxiomC{}\n\\RightLabel{${law}}\n\\UnaryInfC{${equivalence}}\n` +
          `@@PE_PREMISE_0@@\n\\RightLabel{\\(\\leftrightarrow\\)-E}\n` +
          `\\BinaryInfC{${conjunction}}\n\\RightLabel{\\(\\land\\)-E}\n` +
          `\\UnaryInfC{${hit.originalConclusion}}`;
      }
      throw new Error('Unsupported direct class-builder expansion mode');
    }
    if (!definition.startsWith('D')) {
      throw new Error('Invalid canonical membership definition citation');
    }
    const condition = `\\Cond_{${term}}(${witness})`;
    const equivalence = `\\(${membership}\\leftrightarrow ${condition}\\)`;
    const canonical = `\\(${condition}\\)`;
    if (mode === 'membership-i') {
      return `@@PE_PREMISE_0@@\n@@PE_PREMISE_1@@\n` +
        `\\RightLabel{\\(\\land\\)-I}\n\\BinaryInfC{${conjunction}}\n` +
        `\\RightLabel{${definition}}\n\\dashedLine\n\\UnaryInfC{${canonical}}\n` +
        `\\AxiomC{}\n\\RightLabel{${law}}\n\\UnaryInfC{${equivalence}}\n` +
        `\\RightLabel{\\(\\leftrightarrow\\)-E}\n` +
        `\\BinaryInfC{${hit.originalConclusion}}`;
    }
    if (mode === 'membership-e') {
      return `\\AxiomC{}\n\\RightLabel{${law}}\n\\UnaryInfC{${equivalence}}\n` +
        `@@PE_PREMISE_0@@\n\\RightLabel{\\(\\leftrightarrow\\)-E}\n` +
        `\\BinaryInfC{${canonical}}\n\\RightLabel{${definition}}\n\\dashedLine\n` +
        `\\UnaryInfC{${conjunction}}\n\\RightLabel{\\(\\land\\)-E}\n` +
        `\\UnaryInfC{${hit.originalConclusion}}`;
    }
    throw new Error('Unsupported class-builder expansion mode');
  }

  function restrictedTemplate(hit) {
    const {q, witness, instance} = hit.restricted;
    const definitionLabel = restrictedDefinitionLabel(hit.rule);
    const matrix = `(${stripMatrixParens(q.body)})`;
    const instanceMatrix = `(${stripMatrixParens(instance)})`;
    const universal = `\\(\\forall ${q.binder}(\\Set(${q.binder})\\to ${matrix})\\)`;
    const existential = `\\(\\exists ${q.binder}(\\Set(${q.binder})\\land ${matrix})\\)`;
    const instanceImp = `\\(\\Set(${witness})\\to ${instanceMatrix}\\)`;
    const instanceConj = `\\(\\Set(${witness})\\land ${instanceMatrix}\\)`;
    const final = hit.originalConclusion;
    switch (hit.rule.mode) {
      case 'forall-i':
        return `@@PE_PREMISE_0@@\n\\RightLabel{\\(\\to\\)-I, ${hit.restricted.tag}}\n` +
          `\\UnaryInfC{${instanceImp}}\n\\RightLabel{\\(\\forall\\)-I}\n` +
          `\\UnaryInfC{${universal}}\n\\RightLabel{${definitionLabel}}\n\\dashedLine\n\\UnaryInfC{${final}}`;
      case 'forall-e':
        return `@@PE_PREMISE_0@@\n\\RightLabel{${definitionLabel}}\n\\dashedLine\n\\UnaryInfC{${universal}}\n` +
          `\\RightLabel{\\(\\forall\\)-E}\n\\UnaryInfC{${instanceImp}}\n` +
          `@@PE_PREMISE_1@@\n\\RightLabel{\\(\\to\\)-E}\n\\BinaryInfC{${final}}`;
      case 'exists-i':
        return `@@PE_PREMISE_0@@\n@@PE_PREMISE_1@@\n\\RightLabel{\\(\\land\\)-I}\n` +
          `\\BinaryInfC{${instanceConj}}\n\\RightLabel{\\(\\exists\\)-I}\n` +
          `\\UnaryInfC{${existential}}\n\\RightLabel{${definitionLabel}}\n\\dashedLine\n\\UnaryInfC{${final}}`;
      case 'exists-e':
        return `@@PE_PREMISE_0@@\n\\RightLabel{${definitionLabel}}\n\\dashedLine\n\\UnaryInfC{${existential}}\n` +
          `@@PE_PREMISE_1@@\n\\RightLabel{\\(\\exists\\)-E, @@PE_LOCAL_k@@}\n\\BinaryInfC{${final}}`;
      default: throw new Error('Unsupported restricted quantifier rule');
    }
  }

  // R* is a DISPLAY CONVENTION, not a derived rule in proof-rules.json.
  // In particular, forall-I* has a variable-length, formula-valued matrix.
  // It must reconstruct ordinary introductions rather than use the registry's
  // single-symbol schematic unifier. We deliberately fail closed on syntax
  // whose substitutions or assumption dependencies we cannot establish.
  const FORALL_STAR_TOKEN = /\\[A-Za-z@]+(?:_\{?[A-Za-z0-9]+\}?)?|\\.|[A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?|[0-9]+|\s+|[^\s]/g;
  const FORALL_STAR_SPACE = new Set(['\\,', '\\;', '\\:', '\\!', '\\quad', '\\qquad']);
  // TeX sizing commands affect delimiters' appearance, not the formula.
  // In particular, \bigl( ... \bigr) and (...) must match under forall-I*.
  const FORALL_STAR_DELIMITER_SIZE = /^\\(?:left|right|middle|big|Big|bigg|Bigg)(?:[lrm])?$/;
  const FORALL_STAR_VAR = /^(?:[A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?|\\[A-Za-z]+(?:_\{?[A-Za-z0-9]+\}?)?)$/;

  function forallStarTokens(formula) {
    let s = canonicalMathSource(bareMath(formula));
    while (balancedOuterParen(s)) s = s.slice(1, -1).trim();
    return (s.match(FORALL_STAR_TOKEN) || []).filter(
      token => !/^\s+$/.test(token) && !FORALL_STAR_SPACE.has(token) &&
        !FORALL_STAR_DELIMITER_SIZE.test(token)
    );
  }

  // TeX control words must be separated from following letter tokens.
  // Joining \land + y as \landy would silently change the mathematics.
  function forallStarJoin(tokens) {
    let result = '';
    let previous = '';
    for (const token of tokens) {
      // Both \\forall and \\forall_S must be separated from the following
      // binder letter. Without this, joining makes \\forall_Sx (or \\inA).
      if (/^\\[A-Za-z@]+(?:_\{?[A-Za-z0-9]+\}?)?$/.test(previous) &&
          /^[A-Za-z@]/.test(token)) result += ' ';
      result += token;
      previous = token;
    }
    return result;
  }

  // x_0 and x_{0} are TeX spellings of the same variable.
  function forallStarVariableKey(token) {
    return token.replace(/_\{([A-Za-z0-9]+)\}$/, '_$1');
  }

  function isForallIStarLabel(label) {
    const compact = normalizeRuleLabel(label);
    return /^\\forall-I(?:\^\{(?:\*|\\ast)\}|\^(?:\*|\\ast)|\*)$/.test(compact);
  }

  // Collect dependencies at the root of the premise SUBDERIVATION, rather than
  // treating every historical assumption leaf as undischarged. We recognize
  // the primitive discharge rules used by the manuscript. Unrecognized
  // discharges are not assumed: they can only prevent an expansion.
  function forallStarDependencies(subtree) {
    const command = /\\(AxiomC|UnaryInfC|BinaryInfC|TrinaryInfC|QuaternaryInfC|QuinaryInfC|RightLabel|RL)\b/g;
    const arities = {UnaryInfC: 1, BinaryInfC: 2, TrinaryInfC: 3,
                     QuaternaryInfC: 4, QuinaryInfC: 5};
    const stack = [];
    let pending = null;
    let hit;
    while ((hit = command.exec(subtree))) {
      const arg = braced(subtree, command.lastIndex);
      if (!arg) return null;
      command.lastIndex = arg.end;
      if (hit[1] === 'RightLabel' || hit[1] === 'RL') {
        pending = normalizeRuleLabel(arg.content);
        continue;
      }
      if (hit[1] === 'AxiomC') {
        const empty = !forallStarTokens(arg.content).length;
        stack.push({empty, dependencies: empty ? [] : [{formula: arg.content, tag: null}]});
        pending = null;
        continue;
      }
      const arity = arities[hit[1]];
      if (!arity || stack.length < arity) return null;
      const children = stack.splice(-arity, arity);
      const dependencyLists = children.map(child => child.dependencies);
      if (arity === 1 && children[0].empty) {
        const assumption = pending?.match(/^([1-9][0-9]*)$/);
        dependencyLists[0] = assumption
          ? [{formula: arg.content, tag: assumption[1]}] : [];
      } else if (arity === 1) {
        const discharge = pending?.match(/^(?:\\to-I|\\neg-I|CR|\\forall_S-I|\\subseteq-I),([1-9][0-9]*)$/);
        if (discharge) {
          dependencyLists[0] = dependencyLists[0].filter(leaf => leaf.tag !== discharge[1]);
        } else {
          const scoped=pending?.match(/^(?:Trans-I|\\Unique-I),([1-9][0-9]*),([1-9][0-9]*)$/);
          const down=pending?.match(/^Down-I,([1-9][0-9]*)$/);
          const tags=scoped?scoped.slice(1):down?down.slice(1):[];
          if(tags.length)dependencyLists[0]=dependencyLists[0].filter(leaf=>!tags.includes(leaf.tag));
        }
      } else if (arity === 2) {
        const discharge = pending?.match(/^\\exists-E,([1-9][0-9]*)$/);
        const restricted=pending?.match(/^\\exists_S-E,([1-9][0-9]*),([1-9][0-9]*)$/);
        if (discharge) {
          dependencyLists[1] = dependencyLists[1].filter(leaf => leaf.tag !== discharge[1]);
        } else if(restricted) {
          const tags=restricted.slice(1);
          dependencyLists[1]=dependencyLists[1].filter(leaf=>!tags.includes(leaf.tag));
        }
      } else if (arity === 3) {
        const discharge = pending?.match(/^\\lor-E,([1-9][0-9]*),([1-9][0-9]*)$/);
        if (discharge) {
          dependencyLists[1] = dependencyLists[1].filter(leaf => leaf.tag !== discharge[1]);
          dependencyLists[2] = dependencyLists[2].filter(leaf => leaf.tag !== discharge[2]);
        }
      }
      stack.push({empty: false, dependencies: dependencyLists.flat()});
      pending = null;
    }
    return stack.length === 1 ? stack[0].dependencies : null;
  }

  // Quantification normally adds a scope parenthesis around the matrix.
  // Such an outer pair is typographical grouping, not a change of formula.
  function forallStarUnwrapTokens(tokens) {
    let result = tokens.slice();
    while (result[0] === '(' && result[result.length - 1] === ')') {
      let depth = 0;
      let complete = true;
      for (let i = 0; i < result.length; i++) {
        if (result[i] === '(') depth++;
        if (result[i] === ')' && --depth === 0 && i !== result.length - 1) {
          complete = false;
          break;
        }
      }
      if (!complete || depth !== 0) break;
      result = result.slice(1, -1);
    }
    return result;
  }

  // Recognize quantified binders that remain IN the matrix. Generalized
  // variables cannot be shadowed by those binders, and witnesses cannot
  // coincide with them (otherwise substitution may capture variables).
  function forallStarInnerBinders(tokens) {
    const bound = new Set();
    for (let i = 0; i < tokens.length; ++i) {
      if (!['\\forall', '\\exists', '\\forall_S', '\\exists_S', '\\Unique'].includes(tokens[i])) continue;
      let index = i + 1;
      if (tokens[i] === '\\exists' && tokens[index] === '!') index++;
      const binder = tokens[index];
      if (!binder || !FORALL_STAR_VAR.test(binder)) return null;
      bound.add(binder);
    }
    return bound;
  }

  // Return the complete sequence of intermediate conclusions (innermost
  // introduction first), or null unless the primitive-rule side conditions
  // can be established conservatively.
  function matchForallIStar(premiseFormula, finalConclusion, premiseSource) {
    if (/\\(?:vdots|cdots|ldots)\b/.test(premiseSource)) return null;
    const dependencies = forallStarDependencies(premiseSource);
    if (!dependencies) return null;
    const conclusion = forallStarTokens(finalConclusion);
    const premise = forallStarTokens(premiseFormula);
    const prefixes = [];
    let cursor = 0;
    while (conclusion[cursor] === '\\forall' &&
           FORALL_STAR_VAR.test(conclusion[cursor + 1] || '')) {
      const binder = conclusion[cursor + 1];
      if (prefixes.some(x => forallStarVariableKey(x.binder) === forallStarVariableKey(binder))) return null;
      cursor += 2;
      prefixes.push({binder, end: cursor});
    }
    if (!prefixes.length) return null;

    // The final formula can already contain universal quantifiers inherited
    // from the premise. Try every possible number of NEW introductions.
    for (let count = prefixes.length; count >= 1; --count) {
      const binders = prefixes.slice(0, count).map(x => x.binder);
      const matrix = conclusion.slice(prefixes[count - 1].end);
      const matrixView = forallStarUnwrapTokens(matrix);
      if (matrixView.length !== premise.length) continue;
      const inner = forallStarInnerBinders(matrix);
      if (!inner || binders.some(variable => inner.has(variable))) continue;
      const witness = new Map();
      let matches = true;
      for (let i = 0; i < matrixView.length; ++i) {
        const token = matrixView[i];
        if (binders.includes(token)) {
          const actual = premise[i];
          if (!FORALL_STAR_VAR.test(actual)) { matches = false; break; }
          if (witness.has(token) && witness.get(token) !== actual) {
            matches = false; break;
          }
          witness.set(token, actual);
        } else if (token !== premise[i]) {
          matches = false;
          break;
        }
      }
      if (!matches) continue;

      // A vacuously introduced binder has no witness occurrence in the
      // premise. Choose an entirely unused metalinguistic witness for the
      // side-condition check; it will not enter any displayed formula.
      const occupied = new Set([
        ...conclusion, ...premise,
        ...dependencies.flatMap(leaf => forallStarTokens(leaf.formula)),
        ...Array.from(witness.values())
      ].map(forallStarVariableKey));
      for (const binder of binders) {
        if (witness.has(binder)) continue;
        let fresh = 'z_{0}';
        let n = 0;
        while (occupied.has(forallStarVariableKey(fresh))) fresh = `z_{${++n}}`;
        witness.set(binder, fresh);
        occupied.add(forallStarVariableKey(fresh));
      }

      const witnesses = binders.map(x => witness.get(x));
      if (new Set(witnesses.map(forallStarVariableKey)).size !== witnesses.length) continue;
      // Stronger than necessary in some shadowing cases, but safe: no
      // eigenvariable may occur anywhere in the final quantified expression.
      if (witnesses.some(eta => conclusion.some(
        token => forallStarVariableKey(token) === forallStarVariableKey(eta)
      ))) continue;
      if (dependencies.some(leaf => witnesses.some(eta => forallStarTokens(leaf.formula).some(
        token => forallStarVariableKey(token) === forallStarVariableKey(eta)
      )))) continue;

      const steps = [];
      for (let i = count - 1; i >= 0; --i) {
        if (i === 0) {
          steps.push(finalConclusion); // retain the source's final TeX exactly
          continue;
        }
        const stillFree = new Map(binders.slice(0, i).map(x => [x, witness.get(x)]));
        const body = forallStarJoin(matrix.map(token => stillFree.get(token) || token));
        const prefix = binders.slice(i).map(variable => `\\forall ${variable}\\,`).join('');
        steps.push(`\\(${prefix}${body}\\)`);
      }
      return {steps, binders, witnesses};
    }
    return null;
  }

  // Match discharge tags by label meaning, not by math-mode typography.
  // Both schematic n and concrete 3 may be authored inside or outside math mode.
  function applicationLabel(rule, actual) {
    if (rule.kind === 'unique' && rule.variant === 'atmost-intro') {
      const compact = normalizeRuleLabel(canonicalMathSource(actual));
      const match = compact.match(/^\\Unique-I,([1-9]\d*),([1-9]\d*)$/);
      return match && match[1] !== match[2]
        ? {tag: null, tags: [match[1], match[2]]} : null;
    }
    if (rule.kind === 'restricted') return restrictedLabel(rule, actual);
    const expected = normalizeRuleLabel(rule.label);
    const observed = normalizeRuleLabel(actual);
    if(rule.kind==='scoped'){
      const count=rule.discharges.length;
      const expectedParts=expected.split(','), observedParts=observed.split(',');
      if(expectedParts.length!==count+1||observedParts.length!==count+1||
          expectedParts[0]!==observedParts[0])return null;
      const tags=observedParts.slice(1);
      if(tags.some(tag=>!/^[1-9]\d*$/.test(tag))||new Set(tags).size!==count)return null;
      return {tag:null,tags};
    }
    if (rule.kind !== 'subproof') return expected === observed ? {tag: null} : null;
    const schematic = expected.match(/^(.*),([A-Za-z0-9]+)$/);
    const concrete = observed.match(/^(.*),([1-9]\d*)$/);
    if (!schematic || !concrete || schematic[1] !== concrete[1] ||
        schematic[2] !== rule.discharge) return null;
    return {tag: concrete[2]};
  }

  // This narrow open-assumption inspection deliberately fails closed when
  // an eigenvariable occurs in an assumption it cannot establish as discharged.
  // It is NOT a general bound/free-variable analyzer or proof checker.
  function openAssumptions(subtree) {
    const command = /\\(AxiomC|UnaryInfC|BinaryInfC|TrinaryInfC|QuaternaryInfC|QuinaryInfC|RightLabel|RL)\b/g;
    const arities = {UnaryInfC: 1, BinaryInfC: 2, TrinaryInfC: 3,
                     QuaternaryInfC: 4, QuinaryInfC: 5};
    const stack = [];
    let pending = null;
    let hit;
    while ((hit = command.exec(subtree))) {
      const arg = braced(subtree, command.lastIndex);
      if (!arg) return null;
      command.lastIndex = arg.end;
      const name = hit[1];
      if (name === 'RightLabel' || name === 'RL') {
        pending = normalizeRuleLabel(arg.content).replace(/\s+/g, '');
        continue;
      }
      if (name === 'AxiomC') {
        const empty = !mathTokens(arg.content).length;
        stack.push({empty, leaves: empty ? [] : [{formula: arg.content, tag: null}]});
        pending = null;
        continue;
      }
      const arity = arities[name];
      if (!arity || stack.length < arity) return null;
      const children = stack.splice(-arity, arity);
      let leaves = children.flatMap(child => child.leaves);
      if (arity === 1 && children[0].empty) {
        const marker = pending?.match(/^([1-9]\d*)$/);
        leaves = [{formula: arg.content, tag: marker ? marker[1] : null}];
      }
      stack.push({empty: false, leaves});
      pending = null;
    }
    return stack.length === 1 ? stack[0].leaves : null;
  }

  function isSafeSubproof(rule, source, branch, bindings, tag) {
    // A schematic \vdots is not an actual subderivation to graft.
    if (/\\(?:vdots|cdots|ldots)\b/.test(branch)) return false;
    const eigen = bindings[rule.eigen];
    if (!eigen || !SIMPLE_VAR.test(eigen)) return false;
    // Check the eigenvariable condition in the conclusion.
    if (mathTokens(source).includes(eigen)) {
      // 'source' here is the final conclusion, not the whole proof.
      return false;
    }
    const assumptions = openAssumptions(branch);
    if (!assumptions) return false;
    const required = substituteFormula(rule.assumption, bindings);
    const sameFormula = (a, b) => mathTokens(a).join('') === mathTokens(b).join('');
    let discharged = 0;
    for (const leaf of assumptions) {
      if (leaf.tag === tag) {
        if (!sameFormula(leaf.formula, required)) return false;
        discharged++;
      } else if (mathTokens(leaf.formula).includes(eigen)) {
        return false;
      }
    }
    // The selected assumption must really occur in the supplied subproof.
    if (!discharged) return false;
    // Do not reuse a discharge number already consumed inside the branch.
    const rightLabels = /\\(?:RightLabel|RL)\b/g;
    let label;
    while ((label = rightLabels.exec(branch))) {
      const content = braced(branch, rightLabels.lastIndex);
      if (!content) return false;
      rightLabels.lastIndex = content.end;
      if (normalizeRuleLabel(content.content).includes(',') && labelNumbers(content.content).includes(tag)) return false;
    }
    return true;
  }

  // Match a complete branch against one or more discharged assumptions.
  // Eigenvariables may be determined by the assumptions, not by the root.
  function matchScopedApplication(rule, branches, conclusion, labelInfo, source) {
    if(branches.length!==1||labelInfo.tags.length!==rule.assumptions.length)return null;
    const branch=source.slice(branches[0].start,branches[0].end);
    if(/\\(?:vdots|cdots|ldots)\b/.test(branch))return null;
    const matched=matchRule(rule,[branches[0].formula],conclusion);
    if(!matched)return null;
    const dependencies=forallStarDependencies(branch);
    if(!dependencies)return null;
    const bindings=Object.assign(Object.create(null),matched.bindings);
    const tags=labelInfo.tags;
    for(let i=0;i<tags.length;i++){
      const tag=tags[i];
      if(tagIsDischargedWithin(branch,tag))return null;
      const leaves=dependencies.filter(leaf=>leaf.tag===tag);
      if(!leaves.length)return null;
      for(const leaf of leaves){
        const copy=Object.assign(Object.create(null),bindings);
        if(!unifyWithClassTerms(rule.assumptions[i],leaf.formula,rule.vars,copy))return null;
        Object.assign(bindings,copy);
      }
    }
    if(rule.vars.some(v=>!Object.hasOwn(bindings,v)))return null;
    const eigen=rule.eigens.map(v=>bindings[v]);
    if(eigen.some(v=>!v||!SIMPLE_VAR.test(v))||new Set(eigen).size!==eigen.length)return null;
    for(const variable of eigen){
      if(restrictedHasFreeVariable(conclusion,variable)!==false)return null;
      for(const leaf of dependencies){
        if(!tags.includes(leaf.tag)&&restrictedHasFreeVariable(leaf.formula,variable)!==false)return null;
      }
    }
    return {bindings,order:[0],scopedTags:tags};
  }

  // Eqv-Rep is a theorem-based contextual rule, not token-for-token
  // substitution of schematic formula letters.  This first implementation
  // expands its class-specification instance through an explicit Gentzen
  // proof.  Unrecognized formula contexts remain authored, unexpanded.
  function eqvRepTokens(tex) {
    const presentation = new Set([
      '\\bigl', '\\bigr', '\\Bigl', '\\Bigr', '\\big', '\\Big',
      '\\left', '\\right', '\\,', '\\;', '\\:', '\\!',
      '\\quad', '\\qquad'
    ]);
    return mathTokens(tex).filter(token => !presentation.has(token));
  }

  function eqvRepUnwrap(tokens) {
    let t = tokens;
    for (;;) {
      if (t.length < 2) return t;
      const pairs = {'(': ')', '{': '}', '[': ']'};
      const closing = pairs[t[0]];
      if (!closing || t[t.length - 1] !== closing) return t;
      const stack = [];
      let outer = true;
      for (let i = 0; i < t.length; i++) {
        if (pairs[t[i]]) stack.push(pairs[t[i]]);
        else if ([')', '}', ']'].includes(t[i])) {
          if (stack.pop() !== t[i]) return t;
          if (!stack.length && i < t.length - 1) outer = false;
        }
      }
      if (stack.length || !outer) return t;
      t = t.slice(1, -1);
    }
  }

  function eqvRepSplit(tokens, connective) {
    const t = eqvRepUnwrap(tokens);
    const pairs = {'(': ')', '{': '}', '[': ']'};
    const stack = [];
    let division = -1;
    for (let i = 0; i < t.length; i++) {
      const token = t[i];
      if (pairs[token]) stack.push(pairs[token]);
      else if ([')', '}', ']'].includes(token)) {
        if (stack.pop() !== token) return null;
      } else if (token === connective && !stack.length) {
        if (division !== -1) return null;
        division = i;
      }
    }
    if (stack.length || division <= 0 || division >= t.length - 1) return null;
    return [eqvRepUnwrap(t.slice(0, division)),
            eqvRepUnwrap(t.slice(division + 1))];
  }

  function eqvRepKey(tokens) {
    return eqvRepUnwrap(tokens).join('|');
  }

  function eqvRepClassSpec(formula) {
    const t = eqvRepTokens(formula);
    // The particular class specification governed by this expansion:
    // exists eta forall_S xi (xi in eta <-> condition).
    if (t[0] !== '\\exists' || !BINDER_VAR.test(t[1] || '') ||
        t[2] !== '\\forall_S' || !BINDER_VAR.test(t[3] || '')) return null;
    const eta = t[1], xi = t[3];
    const pair = eqvRepSplit(t.slice(4), '\\leftrightarrow');
    if (!pair || eqvRepKey(pair[0]) !== eqvRepKey([xi, '\\in', eta])) return null;
    return {eta, xi, condition: pair[1]};
  }

  function matchEqvRepClassFormation(branches, conclusion) {
    if (branches.length !== 2) return null;
    const target = eqvRepClassSpec(conclusion);
    if (!target) return null;
    for (const order of [[0, 1], [1, 0]]) {
      const theorem = eqvRepSplit(eqvRepTokens(branches[order[0]].formula),
        '\\leftrightarrow');
      const original = eqvRepClassSpec(branches[order[1]].formula);
      if (!theorem || !original || original.eta !== target.eta ||
          original.xi !== target.xi) continue;
      const before = eqvRepKey(original.condition);
      const after = eqvRepKey(target.condition);
      const forward = eqvRepKey(theorem[0]) === before &&
        eqvRepKey(theorem[1]) === after;
      const reverse = eqvRepKey(theorem[1]) === before &&
        eqvRepKey(theorem[0]) === after;
      if (!forward && !reverse) continue;
      // All auxiliary variables are supplied only in the template.  The
      // author remains responsible for the theoremhood of the first premise.
      return {bindings: {}, order, eqvRep: {
        eta: target.eta, xi: target.xi,
        before: original.condition.join(' '),
        after: target.condition.join(' ')
      }};
    }
    return null;
  }

  // One source traversal shared by rules and propositions. Source spans
  // are preserved because the transformer grafts authored TeX.
  function scanProofInferences(source) {
    const stack=[], inferences=[];
    let label=null, malformed=false;
    const command=/\\(AxiomC|UnaryInfC|BinaryInfC|TrinaryInfC|QuaternaryInfC|QuinaryInfC|RightLabel|RL)\b/g;
    const arities={UnaryInfC:1,BinaryInfC:2,TrinaryInfC:3,QuaternaryInfC:4,QuinaryInfC:5};
    let match;
    while ((match=command.exec(source))) {
      const name=match[1], arg=braced(source,command.lastIndex);
      if(!arg){malformed=true;continue;}
      command.lastIndex=arg.end;
      if(name==='RightLabel'||name==='RL'){
        label={value:arg.content.trim(),start:match.index,end:arg.end,command:name};
        continue;
      }
      if(name==='AxiomC'){
        stack.push({formula:arg.content,start:match.index,end:arg.end});
        label=null;continue;
      }
      const arity=arities[name];
      if(!arity||stack.length<arity){malformed=true;label=null;continue;}
      const branches=stack.splice(-arity,arity);
      inferences.push({branches,label,arg,arity});
      stack.push({formula:arg.content,start:branches[0].start,end:arg.end});
      label=null;
    }
    return {inferences,roots:stack,malformed};
  }

  // Common matcher interface. Family-specific side conditions stay
  // separate from traversal, and unknown kinds fail closed.
  const expansionMatchers = new Map([
    ['ordinary', (r,b,c) => matchRule(r,b.map(n=>n.formula),c)],
    ['subproof', (r,b,c,l,s) => {
      const match=matchRule(r,b.map(n=>n.formula),c);
      return match && isSafeSubproof(r,c,s.slice(b[0].start,b[0].end),match.bindings,l.tag)
        ? match : null;
    }],
    ['scoped', matchScopedApplication],
    ['and-con', matchAndConApplication],
    ['builder', (r,b,c) => r.mode.startsWith('bounded-')
      ? matchBoundedBuilderApplication(r,b,c) : matchBuilderApplication(r,b,c)],
    ['restricted', matchRestrictedApplication],
    ['unique', (r,b,c,l,s) => {
      if(r.variant!=='atmost-intro')return matchUniqueApplication(r,b,c);
      if(b.length!==1)return null;
      const info=matchAtMostIntroduction(b[0],c,s.slice(b[0].start,b[0].end),l.tags);
      return info?{bindings:{},order:[0],uniquenessIntro:info}:null;
    }]
  ]);

  function findApplications(source, rules, scanned=scanProofInferences(source)) {
    const hits=[];
    for(const {branches,label,arg,arity} of scanned.inferences) {
      if (label) {
        let rule = null, matchedLabel = null, matched = null;
        if (arity === 1 && isForallIStarLabel(label.value)) {
          const star = matchForallIStar(branches[0].formula, arg.content,
            source.slice(branches[0].start, branches[0].end));
          if (star) {
            rule = {id: 'forall-i-star', kind: 'forall-i-star', fresh: []};
            matchedLabel = {tag: null};
            matched = {bindings: {}, order: [0], forallStar: star};
          }
        }
        if (arity === 2 && normalizeRuleLabel(label.value) === 'Eqv-Rep') {
          const contextual = matchEqvRepClassFormation(branches, arg.content);
          if (contextual) {
            rule = {id: 'rule:eqv-rep', label: 'Eqv-Rep',
                    kind: 'eqv-rep', fresh: [], premises: [0, 1]};
            matchedLabel = {tag: null};
            matched = contextual;
          }
        }
        for (const candidate of (matched ? [] : rules)) {
          if (candidate.premises.length !== arity) continue;
          const candidateLabel = applicationLabel(candidate, label.value);
          if (!candidateLabel) continue;
          const matcher=expansionMatchers.get(candidate.kind || 'ordinary');
          if(!matcher)continue;
          const candidateMatch=matcher(candidate,branches,arg.content,candidateLabel,source);
          if(!candidateMatch)continue;
          rule = candidate;
          matchedLabel = candidateLabel;
          matched = candidateMatch;
          break;
        }
        if (matched) {
          hits.push({
            id: hits.length, rule, bindings: matched.bindings,
            premiseOrder: matched.order,
            dischargeTag: matchedLabel.tag,
            scopedTags: matched.scopedTags,
            restricted: matched.restricted,
            builder: matched.builder,
            andConSide: matched.andConSide,
            unique: matched.unique,
            uniquenessIntro: matched.uniquenessIntro,
            forallStar: matched.forallStar,
            eqvRep: matched.eqvRep,
            originalLabel: label.value,
            start: branches[0].start, end: arg.end,
            labelStart: label.start, labelEnd: label.end,
            labelCommand: label.command,
            premiseSources: matched.order.map(i => source.slice(branches[i].start, branches[i].end)),
            originalConclusion: arg.content
          });
        }
      }
    }
    return hits;
  }

  // A proposition reference keeps its existing P-number hyperlink. The
  // *separate* adjacent ⊕ control triggers expansion, not navigation.
  function referencedProposition(label) {
    if (!/^\s*P\s*\\href\s*\{/.test(label)) return null;
    const match = label.match(/\\href\s*\{[^{}#]*#(prop:[^{}]+)\}\s*\{[^{}]+\}/);
    return match ? match[1] : null;
  }

  function findPropositionApplications(source, propositions, scanned=scanProofInferences(source)) {
    const hits=[];
    for(const {branches,label,arg,arity} of scanned.inferences) {
      const id = label && referencedProposition(label.value);
      const proposition = id && propositions[id];
      if (proposition && (arity === 1 || arity === 2)) {
        for (const variant of proposition.variants) {
          if (variant.premises.length !== arity) continue;
          const schematic = {vars: proposition.vars,
            premises: variant.premises, conclusion: variant.conclusion};
          const matched = (arity === 1 && (
            matchBoundedSubclassProposition(proposition, variant,
              branches[0].formula, arg.content) ||
            matchExplicitBuilderLaw(proposition, variant, branches[0].formula, arg.content) ||
            matchClassTermLawInstance(proposition, variant,
              branches[0].formula, arg.content))) ||
            matchRule(schematic, branches.map(branch=>branch.formula), arg.content);
          if (!matched) continue;
          hits.push({type: 'proposition', proposition, variant,
            rule: {fresh: proposition.fresh}, bindings: matched.bindings,
            boundedSubclass: matched.boundedSubclass,
            explicitBuilderLaw: matched.explicitBuilderLaw,
            premiseSources: (arity === 1 ? [0] : matched.order)
              .map(i=>source.slice(branches[i].start,branches[i].end)),
            start: branches[0].start, end: arg.end,
            labelStart: label.start, labelEnd: label.end,
            labelCommand: label.command, originalLabel: label.value,
            originalConclusion: arg.content});
          break;
        }
      }
    }
    return hits;
  }

  function allApplications(source, rules, propositions) {
    const scanned=scanProofInferences(source);
    if(scanned.malformed||scanned.roots.length!==1) return [];
    const ruleHits = findApplications(source, rules, scanned).flatMap(hit => {
      if (!hit.rule.aliasOf) return [{...hit, type: 'rule'}];
      const prop = propositions[hit.rule.aliasOf];
      const variant = prop?.variants?.[hit.rule.aliasVariant];
      if (!variant?.template) return [];
      // Resolve the shared template only for this application. The registry
      // itself stores a pointer, and the original rule identity is preserved.
      return [{...hit, type:'rule', aliasProposition:prop,
        rule:{...hit.rule,template:variant.template,locals:variant.locals}}];
    });
    const propositionHits = findPropositionApplications(source, propositions, scanned);
    const hits = ruleHits.concat(propositionHits).sort((a, b) =>
      a.labelStart - b.labelStart);
    hits.forEach((hit, index) => { hit.id = index; });
    return hits;
  }

  function markExpandableRules(source, rules, propositions) {
    const hits = allApplications(source, rules, propositions);
    let result = source;
    // Only replace each label, never entire overlapping nested subtrees.
    for (const hit of hits.slice().reverse()) {
      // Math mode is allowed both in the inference symbol and in numbered
      // assumption labels. Never nest an authored label inside \href:
      // MathJax may then parse \( ... \) as invalid nested math and
      // silently omit the link. Keep the label untouched and provide the
      // same separate expansion control used successfully by propositions.
      const prefix = hit.type === 'proposition' ? PROP_LINK_PREFIX : LINK_PREFIX;
      const marker = `\\${hit.labelCommand}{${hit.originalLabel}\\(\\,\\)\\href{${prefix}${hit.id}}{\\(\\oplus\\)}}`;
      result = result.slice(0, hit.labelStart) + marker + result.slice(hit.labelEnd);
    }
    return {tex: result, hits};
  }

  // Read only mathematical formula arguments: inference labels and prose
  // must not affect variable selection. Return ALL variable names, including
  // bound names; those can capture an inserted free variable too.
  function formulaVariablesInProof(tex) {
    const variables = new Set();
    const formulas = /\\(?:AxiomC|UnaryInfC|BinaryInfC|TrinaryInfC|QuaternaryInfC|QuinaryInfC)\b/g;
    let command;
    while ((command = formulas.exec(tex))) {
      const arg = braced(tex, formulas.lastIndex);
      if (!arg) throw new Error('Malformed proof formula while selecting fresh variables');
      formulas.lastIndex = arg.end;
      for (const token of mathTokens(arg.content)) {
        if (SIMPLE_VAR.test(token)) variables.add(token);
      }
    }
    return variables;
  }

  function freshSubstitutions(source, hit) {
    const substitutions = Object.assign(Object.create(null), hit.bindings);
    const fresh = hit.rule.fresh || [];
    const template = hit.variant?.template || hit.rule.template || '';
    const used = formulaVariablesInProof(source);
    // Names already occurring in the template, including its quantified
    // binders, are unavailable unless they are exactly the local variables
    // that this expansion itself renames. This prevents \\forall B(B\\in C)
    // from turning into \\forall B(B\\in B) when C is freshened.
    const locals = new Set(fresh);
    for (const variable of formulaVariablesInProof(template)) {
      if (!locals.has(variable)) used.add(variable);
    }
    for (const value of Object.values(substitutions)) {
      used.add(value);
      // A class-term binding may itself contain variables. Fresh auxiliary
      // variables must not capture any of its free parameters (or binders).
      for (const token of mathTokens(value)) if (BINDER_VAR.test(token)) used.add(token);
    }

    const lower = ['a', 'b', 'c', 'x', 'y', 'z'];
    const upper = ['A', 'B', 'C', 'X', 'Y', 'Z'];
    for (const local of fresh) {
      const isUpper = /^[A-Z]/.test(local);
      const options = isUpper ? upper : lower;
      let candidate = options.find(variable => !used.has(variable));
      if (!candidate) {
        const stem = isUpper ? 'Z' : 'z';
        let next = 0;
        do { candidate = `${stem}_{${next++}}`; } while (used.has(candidate));
      }
      used.add(candidate);
      substitutions[local] = candidate;
    }
    return substitutions;
  }

  // Substitute only the actual formula arguments, not rule names, hyperlinks,
  // label numbers or filenames. Preserve the original final conclusion verbatim.
  function instantiateTemplate(template, substitutions, originalConclusion) {
    const command = /\\(AxiomC|UnaryInfC|BinaryInfC|TrinaryInfC|QuaternaryInfC|QuinaryInfC)\b/g;
    const found = [];
    let match;
    while ((match = command.exec(template))) {
      const arg = braced(template, command.lastIndex);
      if (!arg) throw new Error('Bad formula argument in registered derivation');
      found.push({name: match[1], arg});
      command.lastIndex = arg.end;
    }
    const last = found.length - 1;
    let rewritten = template;
    for (let i = last; i >= 0; i--) {
      const {name, arg} = found[i];
      let formula = (i === last && name !== 'AxiomC')
        ? originalConclusion : substituteFormula(arg.content, substitutions);
      const term = substitutions.T;
      if (term && term.startsWith('\\{') && !(i === last && name !== 'AxiomC')) {
        // Subscripts on the metalinguistic Cond_T and Real_T must be braced
        // when T is instantiated by an actual class-builder expression.
        formula = formula.replaceAll('\\Cond_' + term, '\\Cond_{' + term + '}')
          .replaceAll('\\Real_' + term, '\\Real_{' + term + '}');
      }
      rewritten = rewritten.slice(0, arg.start + 1) + formula +
        rewritten.slice(arg.end - 1);
    }
    return rewritten;
  }

  // Freshen local assumptions by editing only inference labels.
  function freshenLocalDischarges(source, template, localNumbers) {
    if (!localNumbers?.length) return template;
    const used = new Set();
    const command = /\\(?:RightLabel|RL|LeftLabel|LL)\b/g;
    const harvest = tex => {
      const re = new RegExp(command.source, 'g');
      let match;
      while ((match = re.exec(tex))) {
        const arg = braced(tex, re.lastIndex);
        if (!arg) throw new Error('Malformed assumption label');
        re.lastIndex = arg.end;
        for (const tag of labelNumbers(arg.content)) used.add(Number(tag));
      }
    };
    harvest(source);
    harvest(template);
    let result = template;
    for (const local of localNumbers) {
      const placeholder = `@@PE_LOCAL_${local}@@`;
      if (!result.includes(placeholder)) throw new Error(`Missing local discharge slot ${local}`);
      let candidate = 1;
      while (used.has(candidate)) candidate++;
      used.add(candidate);
      result = result.replaceAll(placeholder, String(candidate));
    }
    if (result.includes('@@PE_LOCAL_')) throw new Error('Unresolved local discharge slot');
    return result;
  }

  // Rename assumption classes in a complete theorem proof, along with ALL
  // of their discharge references, to avoid capture in its surrounding proof.
  function freshenTheoremLabels(source, theorem) {
    const command = /\\(?:RightLabel|RL|LeftLabel|LL)\b/g;
    const scan = (tex, fn) => {
      const re = new RegExp(command.source, 'g');
      let match;
      while ((match = re.exec(tex))) {
        const arg = braced(tex, re.lastIndex);
        if (!arg) throw new Error('Malformed theorem inference label');
        re.lastIndex = arg.end;
        fn(arg);
      }
    };
    const used = new Set();
    scan(source, arg => {
      for (const tag of labelNumbers(arg.content)) used.add(Number(tag));
    });
    const labels = new Set();
    scan(theorem, arg => {
      const label = normalizeRuleLabel(arg.content);
      if (/^[1-9]\d*$/.test(label)) labels.add(label);
    });
    const translation = new Map();
    let candidate = 1;
    for (const label of labels) {
      while (used.has(candidate)) candidate++;
      translation.set(label, String(candidate));
      used.add(candidate++);
    }
    const edits = [];
    scan(theorem, arg => {
      const updated = rewrittenLabelNumbers(arg.content, translation);
      if (updated !== arg.content) edits.push([arg.start + 1, arg.end - 1, updated]);
    });
    let result = theorem;
    for (const [start, end, replacement] of edits.reverse()) {
      result = result.slice(0, start) + replacement + result.slice(end);
    }
    return result;
  }

  // Expand the class-specification instance of Eqv-Rep using only
  // primitive logical rules.  No "contextual congruence" leaf is invented;
  // the existing theorem premise is grafted into each needed branch.
  function eqvRepClassFormationTemplate(source, hit) {
    const {eta, xi, before, after} = hit.eqvRep;
    const occupied = new Set(mathTokens(source).filter(token => BINDER_VAR.test(token)));
    let witness = ['h', 'k', 'm', 'H', 'K', 'Z']
      .find(variable => !occupied.has(variable));
    if (!witness) {
      let i = 0;
      do { witness = `z_{${i++}}`; } while (occupied.has(witness));
    }
    const specification = condition =>
      `\\forall_S ${xi} (${xi}\\in ${witness}\\leftrightarrow ${condition})`;
    const whole = condition =>
      `\\exists ${eta}\\,\\forall_S ${xi} (${xi}\\in ${eta}\\leftrightarrow ${condition})`;
    const oldSpec = specification(before);
    const newSpec = specification(after);
    const oldWhole = whole(before);
    const newWhole = whole(after);
    const equivFirst = freshenTheoremLabels(source, hit.premiseSources[0]);
    const equivSecond = freshenTheoremLabels(source + equivFirst, hit.premiseSources[0]);
    const originalExistence = hit.premiseSources[1];
    // One connected tree, with four locally fresh discharge numbers.
    let derivation = String.raw`
${originalExistence}
    \AxiomC{}
    \RightLabel{@@PE_LOCAL_e1@@}
    \UnaryInfC{\(${oldSpec}\)}
    \AxiomC{}
    \RightLabel{@@PE_LOCAL_e2@@}
    \UnaryInfC{\(\Set(${xi})\)}
    \RightLabel{\(\forall_S\)-E}
    \BinaryInfC{\(${xi}\in ${witness}\leftrightarrow ${before}\)}
    \AxiomC{}
    \RightLabel{@@PE_LOCAL_e3@@}
    \UnaryInfC{\(${xi}\in ${witness}\)}
    \RightLabel{\(\leftrightarrow\)-E}
    \BinaryInfC{\(${before}\)}
${equivFirst}
    \RightLabel{\(\leftrightarrow\)-E}
    \BinaryInfC{\(${after}\)}
    \RightLabel{\(\to\)-I, @@PE_LOCAL_e3@@}
    \UnaryInfC{\(${xi}\in ${witness}\to ${after}\)}
${equivSecond}
    \AxiomC{}
    \RightLabel{@@PE_LOCAL_e4@@}
    \UnaryInfC{\(${after}\)}
    \RightLabel{\(\leftrightarrow\)-E}
    \BinaryInfC{\(${before}\)}
    \AxiomC{}
    \RightLabel{@@PE_LOCAL_e1@@}
    \UnaryInfC{\(${oldSpec}\)}
    \AxiomC{}
    \RightLabel{@@PE_LOCAL_e2@@}
    \UnaryInfC{\(\Set(${xi})\)}
    \RightLabel{\(\forall_S\)-E}
    \BinaryInfC{\(${xi}\in ${witness}\leftrightarrow ${before}\)}
    \RightLabel{\(\leftrightarrow\)-E}
    \BinaryInfC{\(${xi}\in ${witness}\)}
    \RightLabel{\(\to\)-I, @@PE_LOCAL_e4@@}
    \UnaryInfC{\(${after}\to ${xi}\in ${witness}\)}
    \RightLabel{\(\leftrightarrow\)-I}
    \BinaryInfC{\(${xi}\in ${witness}\leftrightarrow ${after}\)}
    \RightLabel{\(\forall_S\)-I, @@PE_LOCAL_e2@@}
    \UnaryInfC{\(${newSpec}\)}
    \RightLabel{\(\exists\)-I}
    \UnaryInfC{\(${newWhole}\)}
    \RightLabel{\(\exists\)-E, @@PE_LOCAL_e1@@}
    \BinaryInfC{${hit.originalConclusion}}
`;
    derivation = freshenLocalDischarges(source, derivation,
      ['e1', 'e2', 'e3', 'e4']);
    if (derivation.includes('@@PE_LOCAL_'))
      throw new Error('Unresolved Eqv-Rep assumption marker');
    return derivation;
  }

  // Structural contract, not a logical proof checker. Reject any rewrite
  // that changes the surrounding source, leaves placeholders, disconnects
  // the subtree or changes the conclusion of the selected inference.
  function validateExpansion(source, hit, next) {
    if(typeof next!=='string') throw new Error('Expansion returned no proof source');
    const before=source.slice(0,hit.start), after=source.slice(hit.end);
    if(!next.startsWith(before)||!next.endsWith(after)||next.length<before.length+after.length)
      throw new Error('Expansion modified source outside the selected inference');
    const replacement=next.slice(before.length,next.length-after.length);
    if(/@@PE_(?:PREMISE|LOCAL|DISCHARGE)/.test(replacement))
      throw new Error('Expansion contains an unresolved proof placeholder');
    const parsed=scanProofInferences(replacement);
    if(parsed.malformed||parsed.roots.length!==1)
      throw new Error('Expansion did not produce one connected proof subtree');
    if(formulaKey(parsed.roots[0].formula)!==formulaKey(hit.originalConclusion))
      throw new Error('Expansion changed the conclusion of the selected inference');
    return next;
  }

  function expandApplication(source, hit) {
    if (!hit) return null;
    return validateExpansion(source, hit, transformApplication(source, hit));
  }

  function expandOnce(source, id, rules, propositions) {
    return expandApplication(source,
      allApplications(source,rules,propositions).find(item=>item.id===id));
  }

  // The matcher supplies premises in SCHEMATIC slot order. Preserve the
  // registered justification's primitive inference order even when the
  // derived application was displayed in reverse order.
  // A repeated premise is still the reader's proof. Its external
  // assumptions must retain their identities. Only assumption classes
  // discharged inside the copied subtree receive fresh numbers.
  function freshenCopiedDischarges(source, branch) {
    const labels=/\\(?:RightLabel|RL|LeftLabel|LL)\b/g;
    function scan(tex){
      const re=new RegExp(labels.source,'g'),result=[];
      let match;
      while((match=re.exec(tex))){
        const arg=braced(tex,re.lastIndex);
        if(!arg)throw Error('Malformed copied proof label');
        result.push(arg);re.lastIndex=arg.end;
      }
      return result;
    }
    const original=scan(branch);
    const introduced=new Set(original.map(arg=>normalizeRuleLabel(arg.content))
      .filter(tag=>/^[1-9]\d*$/.test(tag)));
    if(!introduced.size)return branch;
    const dependencies=forallStarDependencies(branch);
    if(!dependencies)throw Error('Cannot establish scope in copied proof');
    const open=new Set(dependencies.map(leaf=>leaf.tag).filter(Boolean));
    const referenced=new Set(original.filter(arg=>normalizeRuleLabel(arg.content).includes(','))
      .flatMap(arg=>labelNumbers(arg.content)));
    // A selected tag which is still open yet referenced by a discharge
    // is ambiguous under the supported scope conventions. Do not copy it.
    for(const tag of introduced)if(open.has(tag)&&referenced.has(tag))
      throw Error('Cannot safely copy ambiguous assumption class '+tag);
    const closed=[...introduced].filter(tag=>!open.has(tag));
    if(!closed.length)return branch;
    const used=new Set([...scan(source),...original].flatMap(arg=>labelNumbers(arg.content)));
    const renaming=new Map();
    let next=1;
    for(const tag of closed){
      while(used.has(String(next)))next++;
      const fresh=String(next++);
      used.add(fresh);renaming.set(tag,fresh);
    }
    let result=branch;
    for(const arg of original.reverse()){
      const label=rewrittenLabelNumbers(arg.content,renaming);
      if(label!==arg.content)
        result=result.slice(0,arg.start+1)+label+result.slice(arg.end-1);
    }
    return result;
  }

  function graftPremises(template, premises, repeat=false, surrounding='') {
    const seen=premises.map(()=>0);
    let occupied=surrounding+template+premises.join('\n');
    const result=template.replace(/@@PE_PREMISE_(\d+)@@/g,(_slot,digits)=>{
      const i=Number(digits);
      if(!Number.isSafeInteger(i)||i>=premises.length)
        throw Error('Invalid premise slot '+digits);
      if(!repeat&&seen[i])throw Error('Repeated premise slot '+digits);
      const branch=seen[i] ? freshenCopiedDischarges(occupied,premises[i]) : premises[i];
      seen[i]++;
      occupied+='\n'+branch;
      return branch;
    });
    if(seen.some(n=>n===0))throw Error('Missing premise slot in registered proof');
    if(/@@PE_PREMISE_/.test(result))throw Error('Unresolved premise slot in registered proof');
    return result;
  }

  // Instantiate the registered authored derivation, retaining its citations.
  // Replace placeholders in one pass so inserted formulas are not rewritten.
  function explicitBuilderLawProof(hit, substitutions) {
    const data=hit.explicitBuilderLaw;
    const template=hit.variant.template;
    const commands=/\\(?:AxiomC|UnaryInfC|BinaryInfC|TrinaryInfC|QuaternaryInfC|QuinaryInfC)\b/g;
    const found=[];let match;
    while((match=commands.exec(template))){
      const arg=braced(template,commands.lastIndex);
      if(!arg)throw Error('Malformed builder-law template');
      found.push(arg);commands.lastIndex=arg.end;
    }
    let result=template;
    const slots=/\\\{\\xi\\mid\\varphi\\\}|\\varphi\[([au])\/\\xi\]|(?<![A-Za-z\\])[au](?![A-Za-z])/g;
    for(let i=found.length-1;i>=0;i--){
      const arg=found[i];
      let formula;
      if(i===found.length-1)formula=hit.originalConclusion;
      else formula=arg.content.replace(slots,(whole,at)=>{
        if(whole==='\\{\\xi\\mid\\varphi\\}')return data.term;
        if(at){
          const witness=substitutions[at];
          if(!witness)throw Error('Unbound builder-law formula argument');
          const body=instantiateBuilderBody(data.body,data.binder,witness);
          if(body===null)throw Error('Unsafe builder-law substitution');
          // Preserve grouping of formula-valued substitution slots.
          return ' ('+body+') ';
        }
        return substitutions[whole]||whole;
      });
      result=result.slice(0,arg.start+1)+formula+result.slice(arg.end-1);
    }
    return result;
  }

  function transformApplication(source, hit) {
    if (hit.type === 'proposition') {
      const substitutions = freshSubstitutions(source, hit);
      let replacement = hit.boundedSubclass
        ? boundedSubclassProof(hit, substitutions)
        : hit.explicitBuilderLaw ? explicitBuilderLawProof(hit,substitutions)
        : instantiateTemplate(hit.variant.template, substitutions, hit.originalConclusion);
      replacement = freshenLocalDischarges(source, replacement, hit.variant.locals);
      if (hit.variant.kind === 'theorem') {
        replacement = freshenTheoremLabels(source, replacement);
      } else {
        replacement = graftPremises(replacement, hit.premiseSources, true, source);
      }
      if (/@@PE_(?:PREMISE|LOCAL)_/.test(replacement)) {
        throw new Error('Unresolved placeholder in proposition proof');
      }
      return source.slice(0, hit.start) + replacement + source.slice(hit.end);
    }
    if (hit.rule.kind === 'eqv-rep') {
      const replacement = eqvRepClassFormationTemplate(source, hit);
      return source.slice(0, hit.start) + replacement + source.slice(hit.end);
    }
    if (hit.rule.kind === 'forall-i-star') {
      let replacement = hit.premiseSources[0];
      for (const formula of hit.forallStar.steps) {
        replacement += `\n\\RightLabel{\\(\\forall\\)-I}\n\\UnaryInfC{${formula}}`;
      }
      return source.slice(0, hit.start) + replacement + source.slice(hit.end);
    }
    if (hit.rule.kind === 'unique' && hit.rule.variant === 'atmost-intro') {
      return expandAtMostIntroduction(source, hit);
    }
    if (hit.rule.kind === 'unique') {
      let replacement = uniqueTemplate(hit);
      replacement = graftPremises(replacement, hit.premiseSources, true, source);
      if (replacement.includes('@@PE_PREMISE_')) {
        throw new Error('Unresolved unique-existence premise placeholder');
      }
      return source.slice(0, hit.start) + replacement + source.slice(hit.end);
    }
    if (hit.rule.kind === 'builder') {
      let replacement = builderTemplate(hit);
      replacement = graftPremises(replacement, hit.premiseSources, true, source);
      if (hit.rule.mode === 'identity-i' || hit.rule.mode === 'identity-e') {
        replacement = freshenLocalDischarges(source, replacement,
          ['cb_set', 'cb_equiv', 'cb_left', 'cb_right', 'cb_identity'].filter(name =>
            replacement.includes(`@@PE_LOCAL_${name}@@`)));
      }
      if (/@@PE_(?:PREMISE|LOCAL)_/.test(replacement)) {
        throw new Error('Unresolved class-builder proof premise');
      }
      return source.slice(0, hit.start) + replacement + source.slice(hit.end);
    }
    if (hit.rule.kind === 'restricted') {
      let replacement = restrictedTemplate(hit);
      const premises=hit.premiseSources.slice();
      if (hit.rule.mode === 'exists-e') {
        premises[1] = replaceRestrictedAssumptions(premises[1],hit.restricted);
      }
      replacement = graftPremises(replacement, premises, true, source);
      if (hit.rule.mode === 'exists-e') {
        replacement = freshenLocalDischarges(source, replacement, ['k']);
      }
      if (/@@PE_(?:PREMISE|LOCAL)_/.test(replacement)) {
        throw new Error('Unresolved restricted-quantifier proof placeholder');
      }
      return source.slice(0, hit.start) + replacement + source.slice(hit.end);
    }
    const substitutions = freshSubstitutions(source, hit);
    const chosenTemplate = hit.rule.kind === 'and-con' && hit.andConSide === 'right'
      ? hit.rule.templateRight : hit.rule.template;
    if (!chosenTemplate) throw new Error('Missing conjunction-congruence template');
    let replacement = instantiateTemplate(
      chosenTemplate, substitutions, hit.originalConclusion
    );
    if (hit.rule.kind === 'subproof') {
      if (!hit.dischargeTag || !replacement.includes('@@PE_DISCHARGE@@')) {
        throw new Error('Missing discharge marker in the registered subproof');
      }
      replacement = replacement.replaceAll('@@PE_DISCHARGE@@',
        hit.dischargeTag);
    }
    if(hit.rule.kind==='scoped'){
      for(let i=0;i<hit.rule.discharges.length;i++){
        const slot='@@PE_DISCHARGE_'+hit.rule.discharges[i]+'@@';
        if(!hit.scopedTags?.[i]||!replacement.includes(slot))throw new Error('Missing scoped discharge marker');
        replacement=replacement.replaceAll(slot,hit.scopedTags[i]);
      }
    }
    replacement = freshenLocalDischarges(source, replacement, hit.rule.locals);
    replacement = graftPremises(replacement, hit.premiseSources);
    return source.slice(0, hit.start) + replacement + source.slice(hit.end);
  }

  // A direction of a proposition may consist solely of forwarding the
  // existing premise to an earlier proposition. That is a real dependency,
  // but it introduces no new proof steps. Transparently expand the earlier
  // proposition in the same click, preserving both provenance links.
  function isPropositionForwarder(hit) {
    return hit?.type === 'proposition' &&
      /^@@PE_PREMISE_0@@\s*\\(?:RightLabel|RL)\s*\{\s*P\s*\\href\{[^{}]+\}\{[^{}]+\}\s*\}\s*\\UnaryInfC\s*\{[^{}]*\}\s*$/.test(
        hit.variant.template.trim()
      );
  }

  function expandWithForwarding(source, id, rules, propositions) {
    const application = allApplications(source, rules, propositions)
      .find(hit => hit.id === id);
    return expandMatchedWithForwarding(source,application,rules,propositions);
  }

  // A bulk caller already has an application found in this exact source.
  function expandMatchedWithForwarding(source,application,rules,propositions){
    if (!application) return null;
    let next = expandApplication(source, application);
    if (!next) return null;
    const origins = application.type === 'proposition'
      ? [application.proposition] : application.aliasProposition
        ? [application.aliasProposition] : [];

    if (isPropositionForwarder(application)) {
      const forwarded = allApplications(next, rules, propositions).find(hit =>
        hit.type === 'proposition' &&
        hit.start === application.start &&
        hit.proposition.id !== application.proposition.id
      );
      if (forwarded) {
        const further = expandApplication(next, forwarded);
        if (further) {
          next = further;
          origins.push(forwarded.proposition);
        }
      }
    }
    return {source: next, origins};
  }

  function locateExplorerMath(stage) {
    const math = window.MathJax?.startup?.document?.math;
    if (!math) return null;
    for (const item of math) {
      if (item.typesetRoot && stage.contains(item.typesetRoot) &&
          /\\begin\s*\{prooftree\}/.test(item.math)) return item;
    }
    return null;
  }

  // A history transition is pure data. The renderer either accepts the
  // next state or the UI reinstalls its previous snapshot.
  function proofHistoryTransition(previous,next,{revert=false,origin=null,resetOrigins=false,saved=null}={}){
    if(typeof next!=='string')throw Error('Missing proof state');
    const history=previous.history.slice();
    const origins=previous.origins.slice();
    const originSnapshots=previous.originSnapshots.map(s=>s.slice());
    if(history.length!==originSnapshots.length)throw Error('Inconsistent proof history');
    if(revert){
      if(!history.length||history.at(-1)!==next)throw Error('Undo target does not match proof history');
      history.pop();
      origins.splice(0,origins.length,...originSnapshots.pop());
    }else{
      history.push(previous.source);
      originSnapshots.push(origins.slice());
      if(saved)origins.splice(0,origins.length,...saved.origins);
      else if(resetOrigins)origins.splice(0);
      else origins.push(origin);
    }
    return {source:next,history,origins,originSnapshots};
  }

  function initialize(stage, item, rules, propositions, dependencies = {}, registryIssue = '') {
    const texEngine = window.MathJax;
    if (typeof texEngine?.tex2svgPromise !== 'function') {
      throw new Error('MathJax SVG renderer unavailable');
    }
    const toolbar = document.querySelector('.proof-explorer-toolbar');
    if (!toolbar) return;
    const fit = toolbar.querySelector('button[aria-label="Fit proof to window"]');
    const initializationStart=performance.now();
    let output = item.typesetRoot;
    let source = item.math;
    const initialSource = source; // Immutable: the mathematical dependency view is not expansion-dependent.
    const history = [];
    const origins = [];  // provenance links, one per expansion
    const originSnapshots = []; // allow undoing Contract All and bulk operations exactly
    let busy = false;
    let bulkBusy = false;
    let hasRendered = false;

    const undo = document.createElement('button');
    undo.type = 'button';
    undo.textContent = 'Undo expansion';
    undo.disabled = true;
    const hint = document.createElement('span');
    hint.className = 'proof-explorer-expansion-note';
    hint.setAttribute('role', 'status');
    const provenance = document.createElement('span');
    provenance.className = 'proof-explorer-provenance';
    // The original viewer supplies zoom controls and textbook navigation.
    // Move these existing controls rather than duplicating their event handlers.
    const heading = toolbar.querySelector('.proof-explorer-title');
    const back = toolbar.querySelector('a[href]');
    const minus = toolbar.querySelector('button[aria-label="Zoom out"]');
    const plus = toolbar.querySelector('button[aria-label="Zoom in"]');
    const makeButton = (name, text) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = text; b.setAttribute('aria-label', name);
      return b;
    };
    const expandAll = makeButton('Expand all rules', 'Expand all');
    const contractAll = makeButton('Contract all rules', 'Contract all');
    const depsToggle = makeButton('Toggle theorem dependencies', 'Dependencies');
    depsToggle.setAttribute('aria-expanded', 'false');


    // Display the *authored result*, not the last proposition unfolded inside
    // its proof.  The source marker survives moving to the sidebar and swapping
    // to explorerderivation; registry metadata supplies its full, stable name.
    function currentResultName() {
      const proof = stage.querySelector(':scope > .explorerderivation, :scope > .formalderivation');
      const rawId = proof?.style.getPropertyValue('--explorer-id').trim();
      const contextId = proof?.dataset.peContextId;
      const index = dependencies?.results || {};
      const ids = [contextId, rawId].filter(Boolean);
      if (rawId && !rawId.includes(':')) {
        ids.push('prop:' + rawId, 'thm:' + rawId, 'lem:' + rawId, 'cor:' + rawId);
      }
      for (const id of ids) {
        const result = index[id];
        if (!result || result.kind === 'axiom') continue;
        const reference = String(result.reference || result.number || '').trim();
        const name = String(result.title || '').trim();
        if (reference && name && reference !== name) return reference + ' — ' + name;
        if (name || reference) return name || reference;
      }
      // A rule justification is also a legitimate standalone derivation.
      // Do not misidentify it as a theorem just because another theorem was
      // cited within the rule's proof.
      const ruleId = ids.find(id => id.startsWith('rule:'));
      if (ruleId) {
        const registered = rules.find(rule => rule.id === ruleId);
        const name = registered?.label?.trim() ||
          ruleId.slice('rule:'.length).replace(/-/g, ' ');
        return 'Derived Rule — ' + name;
      }
      return '';
    }

    const head = document.createElement('div'); head.className = 'pe-toolbar-head';
    const title = document.createElement('div'); title.className = 'pe-toolbar-title-block';
    const mainline = document.createElement('div'); mainline.className = 'pe-toolbar-mainline';
    if (heading) mainline.append(heading);
    title.append(mainline);
    const resultName = currentResultName();
    if (resultName) {
      const subtitle = document.createElement('div');
      subtitle.className = 'pe-current-result';
      subtitle.textContent = resultName;
      title.append(subtitle);
    }
    head.append(title);
    if (back) head.append(back);
    const actions = document.createElement('div'); actions.className = 'pe-toolbar-actions';
    const expansionGroup = document.createElement('div'); expansionGroup.className = 'pe-toolbar-action-group';
    expansionGroup.append(expandAll, contractAll, undo);
    const navigationGroup = document.createElement('div'); navigationGroup.className = 'pe-toolbar-action-group';
    if (minus) navigationGroup.append(minus);
    if (plus) navigationGroup.append(plus);
    if (fit) navigationGroup.append(fit);
    expansionGroup.classList.add('pe-toolbar-expansion-group');
    navigationGroup.classList.add('pe-toolbar-navigation-group');
    const dependencyGroup=document.createElement('div');
    dependencyGroup.className='pe-toolbar-action-group pe-toolbar-dependency-group';
    dependencyGroup.append(depsToggle);
    actions.append(expansionGroup, navigationGroup, dependencyGroup);
    const statusRow = document.createElement('div'); statusRow.className = 'pe-toolbar-status';
    statusRow.append(hint, provenance);
    toolbar.replaceChildren(head, actions, statusRow);

    // The side panel does not observe visual proof expansions. Its inputs are
    // the original authored proof and build-time result metadata, exclusively.
    const overlay = toolbar.closest('.proof-explorer-overlay');
    const viewport = overlay?.querySelector('.proof-explorer-viewport');
    const workspace = document.createElement('div'); workspace.className = 'pe-workspace';
    const sidebar = document.createElement('aside'); sidebar.className = 'pe-dependency-panel';
    sidebar.setAttribute('aria-label', 'Theorem and axiom dependencies');
    sidebar.hidden = true;
    if (viewport && overlay) {
      overlay.insertBefore(workspace, viewport);
      workspace.append(viewport, sidebar);
    }
    // The dependency graph is built from authored proofs at publication time.
    // This view takes a snapshot of the original proof; it never observes
    // expansion/contract state. Derived rules are transparent graph edges.
    const dependencyIndex = dependencies?.results || {};
    const axiomLookup = dependencies?.axioms || {};
    const dependencyRules = dependencies?.rules || {};
    const dependencyRuleLabels = dependencies?.ruleLabels || {};
    // Only expressly registered defining principles count as extension
    // dependencies. Ordinary definitions are deliberately not traced.
    const extensionReferences = dependencies?.extensionReferences || {};
    // Axiom labels and their short rule names resolve to exactly the same
    // result. Their textual names live in the generated registry.
    const axiomAliases = new Map(Object.entries(axiomLookup)
      .filter(([, entry]) => entry?.shortName)
      .map(([number, entry]) => [entry.shortName, number]));
    const depCategoryOrder = id => id.startsWith('axiom:number:') ||
      dependencyIndex[id]?.kind === 'axiom' ? 0 : id.startsWith('rule:') ? 2 : 1;
    function dependencySort(ids) {
      return [...new Set(ids)].sort((a, b) =>
        depCategoryOrder(a) - depCategoryOrder(b) || a.localeCompare(b));
    }
    function dependencyBaseLabel(raw) {
      const withoutMath = normalizeRuleLabel(raw || '');
      return withoutMath.replace(/\\mathrm\s*\{([^{}]*)\}/g, '$1')
        .replace(/\\(?:operatorname|text)\s*\{([^{}]*)\}/g, '$1')
        .replace(/\\mathrm(?=[A-Za-z])/g, '')
        .split(',')[0];
    }
    const DEP_PURE_LOGIC = /^(?:\\(?:forall|exists|land|lor|leftrightarrow|to|neg|bot|top|equiv)(?:_S)?(?:-[IE]\*?)?|=-(?:I|E)|CR|RAA|Eqv-Rep)$/;
    function extractDependencies(tex) {
      const direct = new Set();
      const issues = new Set();
      const command = /\\(?:RightLabel|RL)\b/g;
      let match;
      while ((match = command.exec(tex))) {
        const arg = braced(tex, command.lastIndex);
        if (!arg) { issues.add('Could not read a proof inference label'); break; }
        command.lastIndex = arg.end;
        const raw = arg.content;
        // Lwarp's resolved references have the form
        // \href{Chapter.html#prop:foo}{1.2}; use the stable anchor, not the
        // displayed number, which may change between editions.
        // An explicitly declared defining principle maps to the terminal
        // extension node. A merely mentioned ordinary definition does not.
        const href = /\\href\s*\{[^{}]*?#((?:ax|axiom|prop|th|thm|lem|lemma|cor|meta|def):[^{}#]+)\}\s*\{[^{}]*\}/g;
        let link;
        let cited = false;
        const addReference = id => {
          const extension = extensionReferences[id];
          if (extension) direct.add(extension);
          else if (!id.startsWith('def:')) direct.add(id);
        };
        while ((link = href.exec(raw))) { addReference(link[1]); cited = true; }
        const ref = /\\ref\s*\{((?:ax|axiom|prop|th|thm|lem|lemma|cor|meta|def):[^{}]+)\}/g;
        while ((link = ref.exec(raw))) { addReference(link[1]); cited = true; }
        if (cited) continue;
        const base = dependencyBaseLabel(raw);
        if (!base || /^[1-9]\d*$/.test(base) || /^[a-z]$/.test(base)) continue;
        const axiom = /^A_?\{?(\d+)\}?$/.exec(base);
        if (axiom) { direct.add('axiom:number:' + axiom[1]); continue; }
        if (axiomAliases.has(base)) {
          direct.add('axiom:number:' + axiomAliases.get(base)); continue;
        }
        const transparent = dependencyRuleLabels[base];
        if (transparent?.length) { transparent.forEach(id => direct.add(id)); continue; }
        if (base === 'Def.' || base === 'Def' || base === 'Definition' || base.startsWith('D')) continue;
        if (DEP_PURE_LOGIC.test(base)) continue;
        issues.add('Unindexed inference rule: ' + base);
      }
      return {direct: dependencySort(direct), issues: [...issues]};
    }
    const authoredDependencies = extractDependencies(initialSource);
    // A missing registry must be visible as an unresolved dependency path,
    // never misreported as a proof using no axioms.
    if (registryIssue) authoredDependencies.issues.push(registryIssue);
    const immediateDependencies = authoredDependencies.direct;
    const dependencyRoots = dependencySort(immediateDependencies);

    function dependencyRecord(id) {
      if (id.startsWith('axiom:number:')) {
        const number = id.slice('axiom:number:'.length);
        const axiom = axiomLookup[number];
        return {id, kind: 'axiom', number: 'A' + number,
          reference: axiom?.reference || 'A' + number,
          title: axiom?.title || '', url: axiom?.url || null,
          requires: [], issues: axiom ? [] : ['Unknown axiom reference A' + number]};
      }
      if (id.startsWith('rule:')) {
        const record = dependencyRules[id];
        return record ? {...record, kind: 'rule'} :
          {id, kind: 'rule', requires: [], issues: ['Unindexed derived rule: ' + id]};
      }
      const record = dependencyIndex[id];
      if (record?.kind === 'axiom') {
        const knownNumber = Object.entries(axiomLookup)
          .find(([, entry]) => entry.id === id)?.[0];
        return {...record, number: knownNumber ? 'A' + knownNumber : record.number,
          reference: knownNumber ? 'A' + knownNumber : (record.reference || record.number),
          requires: [], issues: []};
      }
      return record || {id, kind: 'missing', title: id, requires: [],
        issues: ['Unindexed mathematical result: ' + id]};
    }
    function traceDependencies() {
      const foundations = new Map();
      const extensions = new Map();
      const problems = new Set(authoredDependencies.issues);
      const observed = new Set();
      function visit(id, stack) {
        const node = dependencyRecord(id);
        if (stack.has(id)) { problems.add('Cyclic dependency involving ' + id); return; }
        if (node.kind === 'axiom') {
          foundations.set(node.number, node);
          // The axiom is still a foundational dependency even if its source
          // cannot be linked: make the missing source visible.
          for (const issue of node.issues || []) problems.add(issue);
          return;
        }
        if (node.kind === 'extension') {
          // Defining principles of an admitted extension are terminal here;
          // their separate conservativity proof belongs to the appendix.
          extensions.set(node.id, node);
          for (const issue of node.issues || []) problems.add(issue);
          return;
        }
        for (const issue of node.issues || []) problems.add(issue);
        if (observed.has(id)) return;
        observed.add(id);
        const next = new Set(stack); next.add(id);
        for (const child of node.requires || []) visit(child, next);
      }
      dependencyRoots.forEach(id => visit(id, new Set()));
      return {foundations: [...foundations.values()].sort((a, b) =>
          Number(a.number.slice(1)) - Number(b.number.slice(1))),
        extensions: [...extensions.values()].sort((a, b) => a.id.localeCompare(b.id)),
        problems: [...problems].sort()};
    }
    const dependencyTrace = traceDependencies();

    const subscripts = '₀₁₂₃₄₅₆₇₈₉';
    function dependencyReference(node) {
      let raw = String(node.reference || node.number || '').trim();
      if (!raw) return '';
      if (node.kind === 'axiom') {
        const match = /^A_?\{?(\d+)\}?$/.exec(raw);
        return match ? 'A' + [...match[1]].map(digit => subscripts[Number(digit)]).join('') : raw;
      }
      const prefix = {proposition:'P', theorem:'T', lemma:'L',
        corollary:'C', metatheorem:'M'}[node.kind] || '';
      return prefix && /^\d/.test(raw) ? prefix + raw : raw;
    }
    function dependencyDisplayName(node) {
      const reference = dependencyReference(node);
      const title = String(node.title || '').trim();
      return reference && title && reference !== title ? reference + ' — ' + title :
        reference || title || node.id;
    }

    // Compact catalogue of indexed axioms. The active set comes only from
    // the immutable authored dependency trace, never the displayed expansion.
    function renderFoundationStrip() {
      const strip = document.createElement('span');
      strip.className = 'pe-foundation-strip';
      strip.setAttribute('role','group');
      strip.setAttribute('aria-label','Foundations used by the authored proof');
      const prefix=document.createElement('span');
      prefix.className='pe-foundation-prefix';
      prefix.textContent='Foundations:';
      strip.append(prefix);
      const used=new Set(dependencyTrace.foundations.map(node=>node.number));
      // Provisional visual slots, not a declaration of the final axiom count.
      // Real indexed axioms always take precedence and extend the strip.
      const provisionalSlots=Array.from({length:8},(_,i)=>String(i+1));
      const numbers=[...new Set([...provisionalSlots,...Object.keys(axiomLookup),
        ...dependencyTrace.foundations.map(node=>String(node.number).replace(/^A/,''))])]
        .filter(n=>/^\d+$/.test(n)).sort((a,b)=>Number(a)-Number(b));
      const complete=dependencyTrace.problems.length===0;
      for (const number of numbers) {
        const node=dependencyRecord('axiom:number:'+number);
        const symbol=document.createElement('span');
        const active=used.has('A'+number);
        symbol.className='pe-foundation-symbol'+(active?' is-used':'');
        symbol.textContent=dependencyReference(node);
        const reserved=!axiomLookup[number]&&!active;
        if(reserved) symbol.classList.add('is-reserved');
        symbol.title=reserved?dependencyReference(node)+' — provisional slot; not yet introduced':
          dependencyDisplayName(node)+' — '+(active?'used by this proof':
            complete?'not used by this proof':'not established by the partial trace');
        symbol.setAttribute('aria-label',symbol.title);
        strip.append(symbol);
      }
      for (const extension of dependencyTrace.extensions) {
        const symbol=document.createElement('span');
        symbol.className='pe-foundation-symbol pe-foundation-extension is-used';
        symbol.textContent=extension.id==='extension:class-builder'?'CB':dependencyReference(extension)||extension.title;
        symbol.title=dependencyDisplayName(extension)+' — admitted defining principle used by this proof';
        symbol.setAttribute('aria-label',symbol.title);
        strip.append(symbol);
      }
      if (!complete) {
        const warning=document.createElement('span');
        warning.className='pe-foundation-unknown';
        warning.textContent='?';
        warning.title='Partial dependency trace; see Dependencies for unresolved paths';
        strip.append(warning);
      }
      statusRow.append(strip);
    }
    renderFoundationStrip();
    typesetExplorerText(title.querySelector('.pe-current-result'));

    function typesetExplorerText(element) {
      if(!element||!/\\\(|\\\[|\$/.test(element.textContent||''))return;
      // Use the very same mixed-mode parser as inference labels. This also
      // handles dollar-delimited math if the page's MathJax scan does not.
      // Defer until the per-proof math cache has been initialized.
      Promise.resolve().then(async()=>{
        const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
        const nodes=[];let node;
        while((node=walker.nextNode())){
          if(/\\\(|\\\[|\$/.test(node.nodeValue||''))nodes.push(node);
        }
        for(const node of nodes){
          const original=node.nodeValue;
          const rendered=await proofLabel(original);
          if(node.isConnected&&node.nodeValue===original)node.replaceWith(rendered);
        }
        element.dispatchEvent(new CustomEvent('stch:inline-math-ready',{bubbles:true}));
      }).catch(error=>console.warn('Proof Explorer label typesetting:',error));
    }
    function dependencyLink(node, text) {
      if (!node.url) return document.createTextNode(text);
      const link = document.createElement('a');
      link.href = node.url; link.textContent = text;
      link.title = 'Open result in textbook';
      return link;
    }
    function hasVisibleDependency(id, stack = new Set()) {
      if (stack.has(id)) return true; // a cycle is itself a visible warning
      const node = dependencyRecord(id);
      if (node.kind !== 'rule' || (node.issues || []).length) return true;
      const next = new Set(stack); next.add(id);
      return (node.requires || []).some(child => hasVisibleDependency(child, next));
    }
    function visibleDependencies(ids) {
      return dependencySort(ids).filter(id => hasVisibleDependency(id));
    }
    // Proofs about syntax or derivations may be justified by prose
    // metatheory rather than a single Gentzen tree. Such a proof is a
    // legitimate, explicitly declared endpoint, not a missing index. It
    // does not imply that every particular reduction sequence has had its
    // own dependencies enumerated.
    function appendJustificationNote(container, node) {
      if (node.kind !== 'extension' && node.justification !== 'metatheoretical') return;
      const note = document.createElement('small');
      note.className = node.kind === 'extension'
        ? 'pe-dependency-extension-note' : 'pe-dependency-metatheoretical';
      if (node.kind === 'extension') {
        note.append(document.createTextNode('Admitted defining principle justified in '));
        const appendix = document.createElement('a');
        appendix.href = node.appendixUrl;
        appendix.textContent = node.appendixLabel;
        appendix.title = 'Open the technical justification of the Class-Builder Extension';
        note.append(appendix);
        note.append(document.createTextNode('.'));
      } else {
        note.textContent = 'Metatheoretical proof · see text';
      }
      note.style.display = 'block';
      note.style.opacity = '0.72';
      note.style.marginTop = '0.15em';
      container.append(note);
    }
    function renderDependencyBranch(id, ancestors = new Set(), depth = 0) {
      const node = dependencyRecord(id);
      const fragment = document.createDocumentFragment();
      if (node.kind === 'rule') {
        // A rule justifies a step but does not become its own result node.
        if (ancestors.has(id)) {
          const message = document.createElement('li');
          message.className = 'pe-dependency-warning';
          message.textContent = 'Cyclic rule reference: ' + id;
          fragment.append(message); return fragment;
        }
        const next = new Set(ancestors); next.add(id);
        for (const child of visibleDependencies(node.requires || [])) {
          fragment.append(renderDependencyBranch(child, next, depth));
        }
        for (const issue of node.issues || []) {
          const warning = document.createElement('li');
          warning.className = 'pe-dependency-warning';
          warning.textContent = issue; fragment.append(warning);
        }
        return fragment;
      }
      const li = document.createElement('li');
      const label = dependencyDisplayName(node);
      const children = visibleDependencies(node.requires || []);
      if (ancestors.has(id)) {
        li.textContent = label + ' (cycle)';
        li.className = 'pe-dependency-warning';
      } else if (children.length || (node.issues || []).length) {
        const details = document.createElement('details');
        details.open = depth < 2;
        const summary = document.createElement('summary');
        summary.append(dependencyLink(node, label));
        details.append(summary);
        appendJustificationNote(details, node);
        const sublist = document.createElement('ul');
        const next = new Set(ancestors); next.add(id);
        for (const child of children) sublist.append(renderDependencyBranch(child, next, depth + 1));
        for (const issue of node.issues || []) {
          const warning = document.createElement('li');
          warning.className = 'pe-dependency-warning';
          warning.textContent = issue; sublist.append(warning);
        }
        details.append(sublist);
        li.append(details);
      } else {
        li.append(dependencyLink(node, label));
        appendJustificationNote(li, node);
        li.className = node.kind === 'axiom' ? 'pe-dependency-axiom' :
          node.kind === 'extension' ? 'pe-dependency-extension' : '';
      }
      fragment.append(li); return fragment;
    }

    function renderDependencies() {
      sidebar.replaceChildren();
      const header = document.createElement('div');
      header.className = 'pe-dependency-heading';
      const title = document.createElement('h2'); title.textContent = 'Dependency Hierarchy';
      const help = document.createElement('details');
      help.className = 'pe-dependency-help';
      const helpToggle = document.createElement('summary');
      helpToggle.textContent = '?'; helpToggle.title = 'About dependency tracking';
      helpToggle.setAttribute('aria-label', 'About dependency tracking');
      const explanation = document.createElement('p');
      explanation.textContent = 'Foundations actually used by this authored proof, ' +
        'including through earlier results: NBG axioms and admitted defining principles. ' +
        'Ordinary definitions and logical rules are omitted. A Class-Builder Extension ' +
        'dependency means that the proof uses its defining principle, not merely ' +
        'that a class term occurs in the formula. Its admissibility and conservativity ' +
        'are justified separately in the technical appendix. These are dependencies ' +
        'of the chosen proof, not necessarily the fewest assumptions sufficient ' +
        'for the theorem. Explicitly marked metatheoretical proofs are linked ' +
        'to their prose justifications; particular instances may need separate indexing.';
      help.append(helpToggle, explanation);
      header.append(title, help); sidebar.append(header);
      if (dependencyTrace.problems.length) {
        const coverage = document.createElement('p');
        coverage.className = 'pe-dependency-coverage';
        coverage.textContent = 'Partially traced — ' + dependencyTrace.problems.length +
          ' unresolved ' + (dependencyTrace.problems.length === 1 ? 'path' : 'paths');
        sidebar.append(coverage);
      }
      const list = document.createElement('ul'); list.className = 'pe-dependency-tree';
      visibleDependencies(dependencyRoots).forEach(id => list.append(renderDependencyBranch(id)));
      if (list.children.length) sidebar.append(list);
      else {
        const empty = document.createElement('p');
        empty.className = 'pe-dependency-empty';
        empty.textContent = 'No cited axioms, defining principles or prior results found in this proof.';
        sidebar.append(empty);
      }
      if (dependencyTrace.problems.length) {
        const details = document.createElement('details');
        details.className = 'pe-dependency-problems';
        const summary = document.createElement('summary');
        summary.textContent = 'Unresolved Paths (' + dependencyTrace.problems.length + ')';
        details.append(summary);
        const list = document.createElement('ul');
        for (const problem of dependencyTrace.problems) {
          const li = document.createElement('li'); li.textContent = problem;
          list.append(li);
        }
        details.append(list); sidebar.append(details);
      }
    }
    // The foundation trace is needed immediately, but the complete hierarchy
    // need not be materialized until the reader opens the dependency panel.
    let dependencyPanelReady=false;
    depsToggle.addEventListener('click', () => {
      if(!dependencyPanelReady){
        renderDependencies();
        typesetExplorerText(sidebar);
        dependencyPanelReady=true;
      }
      sidebar.hidden = !sidebar.hidden;
      depsToggle.setAttribute('aria-expanded', String(!sidebar.hidden));
      // The proof should stay at its existing scale and may be panned as usual.
      stage.proofExplorerKeepVisible?.();
      stage.proofExplorerSyncLines?.();
    });

    function showProvenance() {
      provenance.replaceChildren();
      const refs = origins.flatMap(value =>
        Array.isArray(value) ? value : value ? [value] : []);
      if (!refs.length) return;
      provenance.append(document.createTextNode('Expanded from: '));
      refs.slice(-8).forEach((ref, i) => {
        if (i) provenance.append(document.createTextNode(' · '));
        const link = document.createElement('a');
        link.href = ref.url;
        link.textContent = `P${ref.number}`;
        link.title = 'Open the original proposition in the textbook';
        provenance.append(link);
      });
      if (refs.length > 8) provenance.append(document.createTextNode(` · +${refs.length - 8} earlier`));
    }

    // Lay out the entire inference subtree, not only the width of its last
    // formula.  MathJax bussproofs can overlap branches with deep descendants.
    const fragmentCache = new Map();
    function parseLayoutTree(tex) {
      const nodes = []; let label = '', leftLabel = '', line = 'solid', anchor = '';
      const arity = {UnaryInfC:1,BinaryInfC:2,TrinaryInfC:3,QuaternaryInfC:4,QuinaryInfC:5};
      const commands = /\\(exploreranchor|AxiomC|UnaryInfC|BinaryInfC|TrinaryInfC|QuaternaryInfC|QuinaryInfC|RightLabel|RL|LeftLabel|LL|noLine|dashedLine|solidLine|singleLine|alwaysNoLine|alwaysDashedLine|alwaysSolidLine|alwaysSingleLine)\b/g;
      let m;
      while ((m = commands.exec(tex))) {
        const name = m[1];
        if (name==='noLine'||name==='alwaysNoLine') {line='none';continue;}
        if (/^(always)?DashedLine$/.test(name) || name==='dashedLine') {line='dashed';continue;}
        if (/^(always)?SolidLine$/.test(name) || name==='solidLine' || name==='singleLine' || name==='alwaysSingleLine') {line='solid';continue;}
        const arg = braced(tex,commands.lastIndex);
        if (!arg) throw new Error('Malformed proof-tree argument: '+name);
        commands.lastIndex=arg.end;
        if (name==='exploreranchor') {
          const candidate=arg.content.trim();
          anchor=/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(candidate)?candidate:'';
          continue;
        }
        if (name==='RightLabel'||name==='RL') {label=arg.content;continue;}
        if (name==='LeftLabel'||name==='LL') {leftLabel=arg.content;continue;}
        if (name==='AxiomC') {
          nodes.push({formula:arg.content,children:[],leaf:true,anchor,start:m.index,end:arg.end});label=leftLabel=anchor='';continue;
        }
        const n=arity[name];
        if (!n||nodes.length<n) throw new Error('Disconnected or malformed proof tree');
        const children=nodes.splice(-n,n);
        nodes.push({formula:arg.content,children,leaf:false,
                    label,leftLabel,line,anchor,start:children[0].start,end:arg.end});
        label=leftLabel=anchor='';line='solid';
      }
      if (nodes.length!==1) throw new Error('Malformed proof tree: '+nodes.length+' roots');
      return nodes[0];
    }
    // Match the exact selected source span, not merely equal formulas.
    // Preserve the selected conclusion, surrounding branches, and only
    // unambiguously retained premise subtrees. Others enter as new material.
    function planProofReveal(before, after, selection) {
      const oldRoot=parseLayoutTree(before), newRoot=parseLayoutTree(after);
      const flatten=root=>{
        const nodes=[];
        const walk=n=>{nodes.push(n);n.children.forEach(walk);};
        walk(root);return nodes;
      };
      const oldNodes=flatten(oldRoot),newNodes=flatten(newRoot);
      if(oldNodes.length>120||newNodes.length>120)return null;
      // Serialize nested arrays once per subtree rather than repeatedly
      // escaping nested JSON strings (which grows exponentially with depth).
      const shape=n=>[formulaKey(n.formula),n.label||'',n.leftLabel||'',
        n.line||'',n.children.map(shape)];
      const fingerprints=new WeakMap();
      const signature=n=>{
        if(!fingerprints.has(n))fingerprints.set(n,JSON.stringify(shape(n)));
        return fingerprints.get(n);
      };
      const oldIndex=new Map(oldNodes.map((n,i)=>[n,i]));
      const newIndex=new Map(newNodes.map((n,i)=>[n,i]));
      const matches=[], used=new Set();
      let selected=null;
      function pair(a,b){
        if(formulaKey(a.formula)!==formulaKey(b.formula)||used.has(b))return false;
        matches.push([oldIndex.get(a),newIndex.get(b)]);
        used.add(b);return true;
      }
      function sameSubtree(a,b){
        if(signature(a)!==signature(b)||!pair(a,b))return;
        a.children.forEach((c,i)=>sameSubtree(c,b.children[i]));
      }
      function walk(a,b){
        if(a.start===selection.start&&a.end===selection.end){
          if(!pair(a,b))return;
          selected=b;
          const descendants=flatten(b).slice(1);
          for(const premise of a.children){
            const key=signature(premise);
            if(a.children.filter(c=>signature(c)===key).length!==1)continue;
            const candidates=descendants.filter(c=>signature(c)===key&&!used.has(c));
            if(candidates.length===1)sameSubtree(premise,candidates[0]);
          }
          return;
        }
        if(a.children.length!==b.children.length||!pair(a,b))return;
        a.children.forEach((c,i)=>walk(c,b.children[i]));
      }
      walk(oldRoot,newRoot);
      if(!selected)return null;
      const introduced=flatten(selected).filter(n=>!used.has(n)).map(n=>newIndex.get(n));
      return {matches,introduced,root:newIndex.get(selected),oldCount:oldNodes.length,newCount:newNodes.length};
    }

    function fragmentTex(raw) {
      return raw.trim().replace(/\\\(|\\\)|\\\[|\\\]/g,'').replace(/\$/g,'');
    }
    async function proofMath(raw) {
      const tex=fragmentTex(raw);
      if (!tex) return document.createElement('span');
      let ready=fragmentCache.get(tex);
      if (!ready) {
        ready=texEngine.tex2svgPromise(tex,{display:false}).then(el=>{
          if (!el.querySelector('svg')||el.querySelector('merror,[data-mml-node="merror"]'))
            throw new Error('Proof math failed: '+tex);
          return el;
        });
        fragmentCache.set(tex,ready);
      }
      return (await ready).cloneNode(true);
    }
    // A bussproofs RightLabel is ordinary mixed-mode text, not one formula.
    // e.g. "\\(\\to\\)-I, 2" has a mathematical arrow but roman "-I, 2".
    // The previous custom renderer removed math delimiters and sent the WHOLE
    // label to MathJax, wrongly italicizing the text and ignoring scriptsize.
    // Parse only genuine math segments as TeX; preserve text and hyperlink
    // segments (including the Explorer's separate expandable rule controls).
    async function proofLabel(raw) {
      const result = document.createDocumentFragment();
      const source = raw.trim();
      let plain = '';
      const flush = () => {
        if (plain) { result.append(document.createTextNode(plain)); plain = ''; }
      };
      for (let i = 0; i < source.length;) {
        const mathOpen = source.startsWith('\\(', i) ? ['\\)', 2]
          : source.startsWith('\\[', i) ? ['\\]', 2]
          : source[i] === '$' && source[i-1] !== '\\' ? ['$', 1] : null;
        if (mathOpen) {
          const [close, openLength] = mathOpen;
          const end = source.indexOf(close, i + openLength);
          if (end !== -1) {
            flush();
            const content = source.slice(i + openLength, end);
            result.append(await proofMath(content));
            i = end + close.length;
            continue;
          }
        }
        if (source.startsWith('\\href', i) && !/[A-Za-z]/.test(source[i+5] || '')) {
          const destination = braced(source, i + 5);
          const linkText = destination && braced(source, destination.end);
          if (linkText) {
            flush();
            const anchor = document.createElement('a');
            anchor.setAttribute('href', destination.content);
            anchor.append(await proofLabel(linkText.content));
            result.append(anchor);
            i = linkText.end;
            continue;
          }
        }
        // Explicit font-size commands in a label have the same meaning as
        // the renderer's scriptsize styling; never print them as plain text.
        const fontCommand = /^\\(?:scriptsize|tiny|footnotesize|normalsize)\b/.exec(source.slice(i));
        if (fontCommand) { flush(); i += fontCommand[0].length; continue; }
        // Un-delimited TeX commands used inside a label are rare, but still
        // allow them to be typeset instead of exposing backslash text.
        const bareCommand = /^\\(?:mathrm|mathsf|textbf|mathbf|operatorname)\b/.exec(source.slice(i));
        if (bareCommand) {
          const argument = braced(source, i + bareCommand[0].length);
          if (argument) {
            flush();
            result.append(await proofMath(source.slice(i, argument.end)));
            i = argument.end;
            continue;
          }
        }
        plain += source[i++];
      }
      flush();
      return result;
    }

    async function proofBranch(node) {
      const container=document.createElement('span');
      container.className='pe-node'+(node.leaf?' pe-leaf':'');
      if (node.anchor) container.dataset.peAnchor=node.anchor;
      if (node.children.length) {
        const premises=document.createElement('span');premises.className='pe-premises';
        for (const child of node.children) premises.append(await proofBranch(child));
        container.append(premises);
      }
      const conclusion=document.createElement('span');conclusion.className='pe-conclusion';
      if (node.formula.trim()) conclusion.append(await proofMath(node.formula));
      if (node.leaf) container.append(conclusion);
      else {
        const step=document.createElement('span');step.className='pe-step';
        const row=document.createElement('span');row.className='pe-rule-row';
        if (node.leftLabel) {
          const l=document.createElement('span');l.className='pe-label pe-left-label';
          l.append(await proofLabel(node.leftLabel));row.append(l);
        }
        const bar=document.createElement('span');bar.className='pe-bar pe-'+node.line;
        row.append(bar);
        if (node.label) {
          const l=document.createElement('span');l.className='pe-label pe-right-label';
          l.append(await proofLabel(node.label));row.append(l);
        }
        step.append(row,conclusion);container.append(step);
      }
      return container;
    }
    async function drawProof(markedSource) {
      const outer=document.createElement('span');outer.className='pe-tree';
      outer.append(await proofBranch(parseLayoutTree(markedSource)));
      return outer;
    }

    // The proof's *layout box* must reserve enough space for a right-hand
    // inference label to sit outside the immediately adjacent formulas.
    // First reserve only the missing side clearance, bottom-up. The premises
    // stay in their normal nested layout; we do not translate formulas or
    // reparent branches. Then trim the painted lines independently.
    function inferenceLayoutAnchors(node) {
      const premises = [...node.children].find(el => el.classList.contains('pe-premises'));
      const step = [...node.children].find(el => el.classList.contains('pe-step'));
      if (!premises || !step) return null;
      const row = step.querySelector(':scope > .pe-rule-row');
      const conclusion = step.querySelector(':scope > .pe-conclusion');
      const bar = row?.querySelector(':scope > .pe-bar');
      if (!row || !conclusion || !bar) return null;
      const anchors = [conclusion];
      for (const child of premises.children) {
        const childStep = [...child.children].find(el => el.classList.contains('pe-step'));
        const childConclusion = childStep
          ? childStep.querySelector(':scope > .pe-conclusion')
          : [...child.children].find(el => el.classList.contains('pe-conclusion'));
        if (childConclusion) anchors.push(childConclusion);
      }
      return {row, step, bar, anchors};
    }

    function inferenceLineMetrics(layout) {
      const {row, anchors} = layout;
      const rowRect = row.getBoundingClientRect();
      if (!rowRect.width || !row.offsetWidth) return null;
      const scale = rowRect.width / row.offsetWidth;
      const toX = x => (x - rowRect.left) / scale;
      const fontSize = parseFloat(getComputedStyle(row).fontSize) || 16;
      // The first margin is visible inference line beyond the formulas;
      // the second is the gap from its endpoint to the printed rule label.
      const padding = fontSize * .60;
      const gap = fontSize * .35;
      const minimum = fontSize * 1.25;
      const rectangles = anchors.map(el => el.getBoundingClientRect())
        .filter(rect => rect.width > 1 && rect.height > 0);
      if (!rectangles.length) return null;
      const naturalLeft = Math.min(...rectangles.map(rect => toX(rect.left))) - padding;
      const naturalRight = Math.max(...rectangles.map(rect => toX(rect.right))) + padding;
      const leftLabel = row.querySelector(':scope > .pe-left-label');
      const rightLabel = row.querySelector(':scope > .pe-right-label');
      const leftWidth = leftLabel ? leftLabel.getBoundingClientRect().width / scale : 0;
      const rightWidth = rightLabel ? rightLabel.getBoundingClientRect().width / scale : 0;
      const parentNode = row.closest('.pe-node');
      const reservedLeft = parseFloat(parentNode?.style.paddingLeft) || 0;
      const reservedRight = parseFloat(parentNode?.style.paddingRight) || 0;
      const lower = (leftLabel ? leftWidth + gap : 0) - reservedLeft;
      const upper = row.offsetWidth + reservedRight - (rightLabel ? rightWidth + gap : 0);
      return {row, scale, toX, naturalLeft, naturalRight, minimum,
              gap, leftLabel, rightLabel, leftWidth, lower, upper};
    }

    function trimInferenceLines(tree) {
      const nodes = [...tree.querySelectorAll('.pe-node:not(.pe-leaf)')];
      // Reserve the smallest needed right/left overhang as side padding on the
      // whole subtree. That keeps the internal premise positions unchanged
      // while sibling branches still account for the extra occupied width.
      // Reading nodes in reverse makes child widths stable before parents.
      for (const node of nodes.reverse()) {
        const layout = inferenceLayoutAnchors(node);
        if (!layout) continue;
        const measured = inferenceLineMetrics(layout);
        if (!measured) continue;
        const {naturalLeft, naturalRight, lower, upper} = measured;
        const shortfallRight = Math.max(0, naturalRight - upper);
        const shortfallLeft = Math.max(0, lower - naturalLeft);
        if (shortfallRight > .5) node.style.paddingRight = `${Math.ceil(shortfallRight + 2)}px`;
        if (shortfallLeft > .5) node.style.paddingLeft = `${Math.ceil(shortfallLeft + 2)}px`;
      }
      // The reserved layout is now stable; move only the visible line ends
      // and labels, never the premises or conclusions.
      for (const node of nodes) {
        const layout = inferenceLayoutAnchors(node);
        if (!layout) continue;
        const measured = inferenceLineMetrics(layout);
        if (!measured) continue;
        const {row, scale, toX, naturalLeft, naturalRight, minimum,
               gap, leftLabel, rightLabel, leftWidth, lower, upper} = measured;
        const room = upper - lower;
        if (room <= 0) continue;
        const required = Math.min(minimum, room);
        const left = Math.max(lower, Math.min(naturalLeft, upper - required));
        const right = Math.min(upper, Math.max(naturalRight, left + required));

        layout.bar.style.setProperty('--pe-line-left', `${left}px`);
        layout.bar.style.setProperty('--pe-line-width', `${right - left}px`);
        if (leftLabel) {
          const originalLeft = toX(leftLabel.getBoundingClientRect().left);
          leftLabel.style.transform = `translateX(${left - gap - leftWidth - originalLeft}px)`;
        }
        if (rightLabel) {
          const originalLeft = toX(rightLabel.getBoundingClientRect().left);
          rightLabel.style.transform = `translateX(${right + gap - originalLeft}px)`;
        }
      }
    }

    // Effects apply only to glyphs and outlines, never to proof layout.
    let revealAnimations=[],revealView=null;
    const cancelReveal=()=>{
      revealAnimations.forEach(a=>a.cancel());revealAnimations=[];revealView=null;
    };
    stage.addEventListener('stch:proof-view-changed',()=>{
      const v=stage.proofExplorerGetView?.();
      if(revealView&&v&&['x','y','scale'].some(k=>Math.abs(v[k]-revealView[k])>.01))cancelReveal();
    });
    viewport?.addEventListener('pointerdown',cancelReveal,{capture:true});
    const revealNodes=tree=>[...tree.querySelectorAll('.pe-node')];
    const glyph=node=>node?.querySelector(':scope > .pe-conclusion > mjx-container, :scope > .pe-step > .pe-conclusion > mjx-container');
    function captureReveal(plan,tree){
      const nodes=revealNodes(tree);
      if(nodes.length!==plan.oldCount)return null;
      return plan.matches.map(([oldIndex,newIndex])=>({
        newIndex,box:glyph(nodes[oldIndex])?.getBoundingClientRect()
      }));
    }
    function playReveal(plan,positions,tree,lineLayer){
      const nodes=revealNodes(tree);
      if(nodes.length!==plan.newCount)return [];
      revealView=stage.proofExplorerGetView?.();
      const scale=revealView?.scale;
      if(!Number.isFinite(scale)||scale<=0)return [];
      const dark=document.documentElement.dataset.bookTheme==='dark';
      const glow=dark?'rgba(152,192,233,.55)':'rgba(72,113,161,.28)';
      const play=(el,frames,options)=>{
        if(el?.animate)revealAnimations.push(el.animate(frames,options));
      };
      for(const {newIndex,box} of positions){
        const el=glyph(nodes[newIndex]),to=el?.getBoundingClientRect();
        if(!box||!to||!box.width||!to.width||!box.height||!to.height)continue;
        const dx=(box.left+box.width/2-to.left-to.width/2)/scale;
        const dy=(box.top+box.height/2-to.top-to.height/2)/scale;
        const ratio=box.width/to.width;
        if(![dx,dy,ratio].every(Number.isFinite)||ratio<=0)continue;
        if(Math.abs(dx)+Math.abs(dy)<.75&&Math.abs(ratio-1)<.01)continue;
        play(el,[{transformOrigin:'center',transform:`translate(${dx}px,${dy}px) scale(${ratio})`},
                 {transformOrigin:'center',transform:'none'}],
          {duration:420,easing:'cubic-bezier(.2,.7,.25,1)'});
      }
      for(const i of plan.introduced){
        const el=glyph(nodes[i]);
        play(el,[{opacity:0,filter:'none',offset:0},
                 {opacity:.9,filter:`drop-shadow(0 0 2.5px ${glow})`,offset:.5},
                 {opacity:1,filter:'none',offset:1}],
          {duration:620,easing:'ease-out'});
      }
      for(const i of [...plan.introduced,plan.root]){
        const row=nodes[i]?.querySelector(':scope > .pe-step > .pe-rule-row');
        for(const label of row?.querySelectorAll(':scope > .pe-label')||[])
          play(label,[{opacity:0},{opacity:1}],{duration:420,easing:'ease-out'});
      }
      play(lineLayer,[{opacity:.15},{opacity:1}],{duration:420,easing:'ease-out'});
      return revealAnimations.slice();
    }

    async function render(savedView = null, transition = null) {
      const firstRender=!hasRendered;
      const renderStart=performance.now();
      const prepared = markExpandableRules(source, rules, propositions);
      const discoveryDone=performance.now();
      let replacement;
      try {
        replacement = await drawProof(prepared.tex);
      } catch (layoutError) {
        // Retain the earlier renderer for an unsupported proof-tree command.
        console.warn('Proof Explorer: full-subtree layout unavailable; using MathJax', layoutError);
        replacement = await texEngine.tex2svgPromise(prepared.tex, {display: true});
      }
      const drawDone=performance.now();
      const lineLayer = viewport?.querySelector('.pe-inference-lines');
      // Opening the Explorer is not a transition between two proof states.
      // Show its first interactive tree immediately; retain fades on expansion.
      const animate = !firstRender && !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
        typeof output.animate === 'function' && typeof replacement.animate === 'function';
      let revealPlan=null, revealPositions=null;
      if(animate&&transition&&output.classList.contains('pe-tree')&&
          replacement.classList.contains('pe-tree')&&
          stage.closest('.proof-explorer-overlay')?.querySelector('.pe-commentary-guide:not([hidden])')){
        try{
          revealPlan=planProofReveal(transition.before,source,transition.selection);
          if(revealPlan)revealPositions=captureReveal(revealPlan,output);
        }catch(error){console.warn('Proof reveal unavailable; using ordinary transition',error);}
      }
      const continuous=!!(revealPlan&&revealPositions);
      cancelReveal();
      let outgoing = [];
      if (animate) {
        stage.dispatchEvent(new CustomEvent('stch:proof-will-render', {bubbles:true}));
        outgoing = (continuous?[lineLayer]:[output,lineLayer]).filter(el=>typeof el?.animate === 'function')
          .map(el=>el.animate([{opacity:1},{opacity:continuous ? .18 : .45}], {
            duration:continuous ? 100 : 150,easing:'ease-in-out',fill:'forwards'}));
        await Promise.allSettled(outgoing.map(animation=>animation.finished));
      }
      const oldBox = output.getBoundingClientRect();
      output.replaceWith(replacement);
      output = replacement;
      // The line layer is reused, so remove the old fade before redrawing it.
      outgoing.forEach(animation=>animation.cancel());
      if (replacement.classList.contains('pe-tree')) trimInferenceLines(replacement);
      // Update viewport-level inference strokes from their freshly trimmed geometry.
      // The SVG stays outside the scaled stage throughout all zoom and pan events.
      stage.proofExplorerSyncLines?.();
      const newBox = replacement.getBoundingClientRect();
      if (oldBox && newBox && stage.proofExplorerPanBy) {
        stage.proofExplorerPanBy(
          (oldBox.left + oldBox.right - newBox.left - newBox.right) / 2,
          oldBox.bottom - newBox.bottom
        );
      }
      if (savedView) stage.proofExplorerSetView?.(savedView);
      else if (!hasRendered) stage.proofExplorerCenterIfFits?.();
      else stage.proofExplorerKeepVisible?.();
      hasRendered=true;
      // The screen-space inference strokes and formulas fade together.
      // Pan and zoom remain immediate; only actual proof redraws blend.
      let incoming = animate && !continuous
        ? [replacement, lineLayer].filter(el=>typeof el?.animate === 'function')
            .map(el=>el.animate([{opacity:.45},{opacity:1}], {
              duration:250,easing:'ease-in-out'}))
        : [];
      hint.textContent = registryIssue || (prepared.hits.length
        ? `Click ⊕ beside a derived rule or proposition to expand (${prepared.hits.length} available).`
        : history.length ? 'No further registered expansions in this tree.'
          : 'No registered expandable rules in this tree.');
      undo.disabled = history.length === 0;
      expandAll.disabled = prepared.hits.length === 0;
      contractAll.disabled = source === initialSource;
      stage.dataset.peHistoryDepth=String(history.length);
      if(firstRender){
        const ready=performance.now();
        stage.dataset.peReadyMs=ready.toFixed(2);
        stage.dataset.peInitializeMs=(ready-initializationStart).toFixed(2);
        stage.dataset.peDiscoveryMs=(discoveryDone-renderStart).toFixed(2);
        stage.dataset.peDrawMs=(drawDone-discoveryDone).toFixed(2);
        stage.dataset.peLayoutMs=(ready-drawDone).toFixed(2);
      }
      showProvenance();
      // Optional presentation modules may observe a successful redraw.
      // No commentary metadata participates in the mathematical expansion.
      stage.dispatchEvent(new CustomEvent('stch:proof-rendered', {bubbles:true}));
      // Measure after the synchronous guided composition.
      if(continuous){
        try{incoming=playReveal(revealPlan,revealPositions,replacement,lineLayer);}
        catch(error){cancelReveal();console.warn('Proof reveal animation unavailable',error);}
      }
      await Promise.allSettled(incoming.map(animation=>animation.finished));
      if(continuous){revealAnimations=[];revealView=null;}
    }

    function snapshotHistory(){
      return {source,history:history.slice(),origins:origins.slice(),
        originSnapshots:originSnapshots.map(s=>s.slice())};
    }
    function installHistory(state){
      source=state.source;
      history.splice(0,history.length,...state.history);
      origins.splice(0,origins.length,...state.origins);
      originSnapshots.splice(0,originSnapshots.length,...state.originSnapshots);
    }

    async function change(next, revert = false, origin = null, resetOrigins = false, saved = null, selection = null) {
      if (busy) return;
      busy = true;
      const previous=snapshotHistory();
      const previousOutput=output;
      const previousView=stage.proofExplorerGetView?.();
      const previousRendered=hasRendered;
      try {
        const proposed=proofHistoryTransition(previous,next,{revert,origin,resetOrigins,saved});
        installHistory(proposed);
        await render(saved?.view,selection?{before:previous.source,selection}:null);
      } catch (error) {
        installHistory(previous);
        hasRendered=previousRendered;
        // A post-swap layout failure must not leave the displayed tree
        // ahead of its source/history. The old node is retained until the
        // transaction commits; restore that exact DOM rather than guessing
        // at a second mathematical transformation.
        try{
          if(output!==previousOutput && stage.contains(output)){
            output.replaceWith(previousOutput);
            output=previousOutput;
          }
          cancelReveal();
          for(const el of [output,viewport?.querySelector('.pe-inference-lines')]){
            el?.getAnimations?.().forEach(animation=>animation.cancel());
          }
          stage.proofExplorerSetView?.(previousView);
          stage.proofExplorerSyncLines?.();
          stage.dataset.peHistoryDepth=String(history.length);
          showProvenance();
          stage.dispatchEvent(new CustomEvent('stch:proof-rendered',{bubbles:true}));
        }catch(rollbackError){
          console.error('Proof Explorer layout rollback:',rollbackError);
        }
        undo.disabled=history.length===0;
        contractAll.disabled=source===initialSource;
        expandAll.disabled=allApplications(source,rules,propositions).length===0;
        hint.textContent = 'Could not redraw the tree; original kept.';
        console.error('Proof Explorer expansion:', error);
      } finally {
        busy = false;
      }
    }

    // Only the optional guide controller captures/restores these snapshots.
    // Restoration is an ordinary undoable history action. No synthetic rule
    // expansion or dependency calculation is performed by commentary.
    stage.proofExplorerCaptureGuideState = () => ({
      source, origins: origins.slice(), view:stage.proofExplorerGetView?.()
    });
    stage.proofExplorerRestoreGuideState = async saved => {
      if (busy || bulkBusy || !saved || typeof saved.source!=='string') return false;
      if (saved.source===source) {
        stage.proofExplorerSetView?.(saved.view);
        return true;
      }
      await change(saved.source,false,null,false,saved);
      return source===saved.source;
    };

    // Expand All is recursive: newly revealed rules are eligible immediately.
    // Commit as ONE history action and redraw only when the batch finishes.
    // Bounded work avoids locking a browser on a very large textbook proof.
    expandAll.addEventListener('click', async () => {
      if (busy || bulkBusy) return;
      bulkBusy = true;
      expandAll.disabled = contractAll.disabled = undo.disabled = true;
      let next = source;
      let expanded = 0;
      const acquired = [];
      const MAX_STEPS = 150;
      const MAX_SOURCE_LENGTH = 1000000;
      try {
        while (expanded < MAX_STEPS && next.length < MAX_SOURCE_LENGTH) {
          const candidates = allApplications(next, rules, propositions);
          if (!candidates.length) break;
          let replacement = null;
          for (const candidate of candidates.slice().reverse()) {
            try {
              const proposed = expandMatchedWithForwarding(next, candidate, rules, propositions);
              if (proposed && proposed.source !== next) {
                replacement = proposed; break;
              }
            } catch (error) {
              console.warn('Skipping unavailable expansion:', error);
            }
          }
          if (!replacement) break;
          next = replacement.source;
          acquired.push(...replacement.origins);
          expanded++;
          if (expanded % 8 === 0) {
            hint.textContent = `Expanding… ${expanded} inferences`;
            await new Promise(resolve => requestAnimationFrame(resolve));
          }
        }
        if (next !== source) await change(next, false, acquired);
        if (expanded >= MAX_STEPS || next.length >= MAX_SOURCE_LENGTH) {
          hint.textContent = `Expanded ${expanded} inferences; safety limit reached. Expand all again to continue.`;
        }
      } catch (error) {
        console.error('Expand All:', error);
        hint.textContent = 'Expand All could not finish. The previous proof is unchanged.';
      } finally {
        bulkBusy = false;
        undo.disabled = history.length === 0;
        contractAll.disabled = source === initialSource;
        expandAll.disabled = allApplications(source, rules, propositions).length === 0;
      }
    });
    contractAll.addEventListener('click', () => {
      if (busy || bulkBusy || source === initialSource) return;
      change(initialSource, false, null, true);
    });

    stage.addEventListener('click', event => {
      if (busy || bulkBusy) return;
      const link = event.target.closest?.('a[href]');
      const href = link?.getAttribute('href');
      const prefix = href?.startsWith(LINK_PREFIX) ? LINK_PREFIX
        : href?.startsWith(PROP_LINK_PREFIX) ? PROP_LINK_PREFIX : null;
      if (!prefix) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const id = Number(href.slice(prefix.length));
      if (!Number.isSafeInteger(id)) return;
      try {
        const selected=allApplications(source,rules,propositions).find(hit=>hit.id===id);
        const expansion=expandMatchedWithForwarding(source,selected,rules,propositions);
        if (expansion) change(expansion.source, false,
          expansion.origins.length ? expansion.origins : null,false,null,selected);
      } catch (error) {
        hint.textContent = 'Could not expand this rule; proof unchanged.';
        console.error('Proof Explorer expansion:', error);
      }
    }, true);
    undo.addEventListener('click', () => {
      if (busy || bulkBusy || !history.length) return;
      change(history[history.length - 1], true);
    });

    render().catch(error => {
      hint.textContent = 'Expansion is unavailable for this tree.';
      console.warn('Proof Explorer:', error);
    });
  }

  function showStartupWarning(message) {
    const toolbar = document.querySelector('.proof-explorer-toolbar');
    if (!toolbar) return;
    const target = toolbar.querySelector('.pe-toolbar-status') || toolbar;
    let warning = target.querySelector('.pe-explorer-warning');
    if (!warning) {
      warning = document.createElement('span');
      warning.className = 'pe-explorer-warning';
      warning.setAttribute('role', 'status');
      target.append(warning);
    }
    warning.textContent = message;
  }

  function start(rules, propositions, dependencies, registryIssue = '') {
    const stage = document.querySelector('.proof-explorer-stage');
    if (!stage) return false;
    const snippet = stage.querySelector(':scope > .formalderivation');
    const key = snippet?.style.getPropertyValue('--explorer-id').trim();
    if (key && [...document.querySelectorAll('.explorerderivation')]
      .some(el => el.style.getPropertyValue('--explorer-id').trim() === key)) return false;
    const item = locateExplorerMath(stage);
    if (!item) return false;
    try {
      initialize(stage, item, rules, propositions, dependencies, registryIssue);
    } catch (error) {
      // A diagnostic must remain visible in the viewer even if a future
      // registry or rendering change prevents constructing the new sidebar.
      console.error('Proof Explorer: could not initialize enhanced viewer:', error);
      showStartupWarning('Proof Explorer enhancement failed: ' + error.message +
        '. Zoom and textbook navigation remain available.');
      return true;
    }
    return true;
  }

  async function waitForExplorer() {
    const url = new URL('assets/proof-rules.json', location.href);
    // The basic proof viewer must never depend on the JSON registry. If the
    // registry is absent, stale or malformed, initialize the enhanced toolbar
    // with no expansion rules and an explicit incomplete-dependency warning.
    let data = {rules: {}, propositions: {}, dependencies: {}};
    let registryIssue = '';
    try {
      const response = await fetch(url, {cache: 'no-cache'});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const candidate = await response.json();
      if (candidate.version !== 7 || !candidate.rules || !candidate.propositions) {
        throw new Error('Incompatible proof registry (expected version 7)');
      }
      data = candidate;
    } catch (error) {
      console.warn('Proof Explorer: rule registry unavailable:', error);
      registryIssue = 'Proof registry unavailable (' + error.message +
        '). Expansions are disabled and the dependency index is incomplete.';
    }
    const rules = Object.values(data.rules);
    const propositions = data.propositions;
    const dependencies = data.dependencies || {};
    if (start(rules, propositions, dependencies, registryIssue)) return;
    // The full explorerderivation may be moved into the stage after MathJax
    // settles. Observe that transition without requiring proof JSON to load.
    const observer = new MutationObserver(() => {
      if (start(rules, propositions, dependencies, registryIssue)) observer.disconnect();
    });
    observer.observe(document.body, {childList: true, subtree: true});
    setTimeout(() => {
      observer.disconnect();
      if (!document.querySelector('.pe-toolbar-head')) {
        showStartupWarning('Proof Explorer could not locate the authored MathJax derivation. ' +
          'Zoom and textbook navigation remain available.');
      }
    }, 12000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', waitForExplorer, {once: true});
  } else {
    waitForExplorer();
  }
})();


/* Standalone Proof Explorer entry points.
   If a full explorerderivation has no corresponding sidebar formalderivation,
   put a microscope link in the associated statement heading or prose rail,
   using the same placement helpers as contextual derivation buttons.
   No new LaTeX commands or extra proof trees.
   The link uses the same full-window viewer as sidebar-launched proofs. */
(() => {
  'use strict';
  // A shared, accessible microscope for direct Explorer links.
  function microscopeLink(url) {
    const link=document.createElement('a');
    link.className='proof-explorer-launch gentzen-microscope-link';
    link.setAttribute('aria-label','Open in Proof Explorer');
    link.title='Open in Proof Explorer';
    link.href=url.href;
    link.target='_blank';link.rel='noopener';
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false');
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d','M6 18h8 M3 22h18 M14 22a7 7 0 1 0 0-14h-1 M9 14h2 M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2z M12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3');
    path.setAttribute('fill','none');
    path.setAttribute('stroke','currentColor');
    path.setAttribute('stroke-width','1.5');
    path.setAttribute('stroke-linecap','round');
    path.setAttribute('stroke-linejoin','round');
    svg.append(path);link.append(svg);
    return link;
  }
  function installStandaloneExplorerLinks() {
    if (new URLSearchParams(location.search).has('proof-explorer')) return;
    const main = document.querySelector('main.bodycontainer');
    if (!main) return;

    const homeHeading=main.querySelector('.book-landing-explorer-heading > p');
    if(homeHeading&&!homeHeading.querySelector('.gentzen-microscope-link')){
      const url=new URL('Axiom-Extensionality.html',location.href);
      url.searchParams.set('proof-explorer','mutual-inclusion');
      url.searchParams.set('proof-guide','1');
      const group=document.createElement('span');
      group.className='book-landing-heading-control';
      group.append(microscopeLink(url));homeHeading.append(group);
    }

    const idOf = element =>
      element.style.getPropertyValue('--explorer-id').trim();
    const sidebarIds = new Set(
      [...document.querySelectorAll('.formalderivation')]
        .map(idOf).filter(Boolean)
    );
    const fullProofs = [...main.querySelectorAll('.explorerderivation')];
    const counts = new Map();
    for (const proof of fullProofs) {
      const id = idOf(proof);
      if (id) counts.set(id, (counts.get(id) || 0) + 1);
    }

    // Resolve every standalone proof's context before inserting controls.
    // Explicit result IDs are authoritative; legacy short IDs (e.g. MI)
    // can name a rule or proposition. Only use structural adjacency when
    // the ID has no matching result, and never cross a section boundary.
    const theoremSelector='[class*="amsthmbody"]';
    const resultLabel=/^(?:prop|thm|theorem|th|lem|lemma|cor|corollary|meta|ax|axiom|rule):/;
    const previousContent=node=>{
      let p=node.previousElementSibling;
      while(p&&!p.textContent.trim()&&!p.querySelector('img,svg,mjx-container,button,a[href]')&&
        !p.matches(theoremSelector+',.amsthmproof,h1,h2,h3,h4,h5,h6,.formalderivation,.explorerderivation'))
        p=p.previousElementSibling;
      return p;
    };
    function contextFor(proof,id){
      const exact=[id,'rule:'+id,'prop:'+id,'meta:'+id]
        .map(key=>document.getElementById(key))
        .find(node=>node&&main.contains(node)&&node.closest(theoremSelector)&&
          (node.compareDocumentPosition(proof)&Node.DOCUMENT_POSITION_FOLLOWING));
      if(exact)return {theorem:exact.closest(theoremSelector),label:exact.id};
      const preceding=previousContent(proof);
      const prose=preceding?.matches('.amsthmproof')?preceding:null;
      const candidate=proof.closest(theoremSelector)||
        (prose?previousContent(prose):preceding);
      const theorem=candidate?.matches(theoremSelector)?candidate:null;
      const label=theorem&&[...theorem.querySelectorAll('[id]')].find(n=>resultLabel.test(n.id))?.id;
      return {theorem,label,host:prose?.querySelector('p')||(preceding?.matches('p')?preceding:null)};
    }
    const contexts=new Map(fullProofs.map(proof=>[proof,contextFor(proof,idOf(proof))]));

    for (const proof of fullProofs) {
      const id = idOf(proof);
      // A sidebar proof already has its own Explorer entry point.
      // Unidentified or ambiguously identified proofs cannot be linked safely.
      if (!id || sidebarIds.has(id) || counts.get(id) !== 1 ||
          proof.dataset.directExplorerLauncher === 'true') continue;

      const url = new URL(location.href);
      url.searchParams.set('proof-explorer', id);
      // Return to the same statement the reader launched from.
      const context=contexts.get(proof)||{};
      url.hash=context.label||(document.getElementById(id)?id:'');
      if(context.label)proof.dataset.peContextId=context.label;
      const link=microscopeLink(url);
      if(!gentzenControlPlacement.addTheoremSymbol(context.theorem,link)&&
         !gentzenControlPlacement.addProseSymbol(context.host,link)){
        // Unknown/unsupported manuscript structure: retain a reachable link.
        const trigger=document.createElement('div');
        trigger.className='derivation-trigger gentzen-symbol-fallback';
        trigger.append(link);
        proof.before(trigger);
      }
      proof.dataset.directExplorerLauncher = 'true';
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installStandaloneExplorerLinks,
      {once: true});
  } else {
    installStandaloneExplorerLinks();
  }
})();
/* Optional, author-supplied commentary. The controller observes successful
   redraws and uses the existing controls; it never edits a proof or registry. */
(() => {
  'use strict';
  if (!new URLSearchParams(location.search).has('proof-explorer')) return;

  const style = document.createElement('style');
  style.textContent = `
    .pe-commentary-panel {
      --pe-note-bg: #fdfcf8;
      --pe-note-border: #bdb8ae;
      --pe-note-accent: #305b83;
      --pe-note-action-bg: #dceaf7;
      position: absolute; z-index: 4; width: min(340px, calc(100% - 24px));
      max-height: min(42vh, 360px); overflow: auto; box-sizing: border-box;
      background: var(--pe-note-bg); color: inherit;
      border: 1px solid var(--pe-note-border); border-radius: .55rem;
      padding: .8rem 1rem .7rem;
      box-shadow: 0 5px 20px #0002;
      touch-action: auto;
    }
    html[data-book-theme="dark"] .pe-commentary-panel {
      --pe-note-bg: #282e36;
      --pe-note-border: #515c69;
      --pe-note-accent: #b4d7fa;
      --pe-note-action-bg: #354e67;
      box-shadow: 0 5px 20px #0004;
    }
    .pe-commentary-panel.pe-commentary-docked {
      position: relative; inset: auto !important; flex: 0 0 auto;
      width: min(680px, calc(100% - 24px)); max-height: 34vh;
      align-self: center; margin: .45rem auto .65rem;
      box-shadow: none;
    }
    .pe-commentary-panel[hidden], .pe-commentary-step[hidden],
    .pe-commentary-controls[hidden], .pe-commentary-status[hidden] { display: none !important; }
    .pe-commentary-guide {
      width: min(440px, calc(100% - 24px));
      max-height: min(54vh, 480px);
      padding: 2.45rem 1.5rem 1rem;
    }
    .pe-commentary-guide.pe-commentary-docked { width: min(560px, calc(100% - 24px)); max-height: 36vh; }
    .pe-dependency-panel > .pe-commentary-completion {
      position: relative; inset: auto !important;
      width: 100%; max-height: none; overflow: visible;
      margin: .85rem 0 0; box-shadow: none;
    }
    .pe-commentary-guide .pe-commentary-finish {
      border: 1px solid #8887;
      border-radius: .3rem;
      padding: .3rem .6rem;
    }
    /* Equal text insets, a hanging-free block of justified prose, and
       separate space above the text for the grip and close control. */
    .pe-commentary-guide .pe-commentary-body {
      padding: 0;
      font-size: .98rem;
      line-height: var(--book-note-leading);
    }
    .pe-commentary-guide .pe-commentary-body p {
      text-align: justify !important;
      text-indent: 0;
      hyphens: auto;
      line-height: var(--book-note-leading);
      margin: 0 0 .7em;
    }
    .pe-commentary-guide .pe-commentary-body p:last-child { margin-bottom: .15rem; }
    .proof-explorer-toolbar button.pe-commentary-deps {
      color: #825709 !important; border-color: #ad873f;
      text-shadow: 0 0 6px #b58b2830;
    }
    html[data-book-theme="dark"] .proof-explorer-toolbar button.pe-commentary-deps {
      color: #f3d37e !important; border-color: #a68d50;
      text-shadow: 0 0 8px #f4cb6250;
    }
    .pe-commentary-guide .pe-commentary-controls {
      justify-content: space-between; gap: .45rem;
      border-top: 0; padding-top: 0; margin-top: .9rem;
    }
    .pe-commentary-guide .pe-commentary-controls button {
      border: 0; padding: .2rem .25rem;
    }
    .pe-commentary-guide .pe-commentary-controls button:focus-visible {
      outline: 1px solid currentColor;
    }
    .pe-commentary-progress { font-size: .75rem; opacity: .6; }
    .pe-commentary-guide .pe-commentary-controls > .pe-commentary-progress { margin-inline-start: auto; }
    .pe-commentary-inner { position: relative; }
    .pe-commentary-head { position: absolute; top: -.35rem; right: -.5rem; }
    /* A small dedicated grip keeps prose selectable and never steals
       dragging gestures from the proof canvas. */
    .pe-commentary-panel .pe-commentary-grip {
      position: absolute; top: -.78rem; left: 50%; transform: translateX(-50%);
      width: 2.7rem; height: .85rem; padding: 0; border: 0;
      background: transparent; cursor: grab; touch-action: none;
      user-select: none; z-index: 1;
    }
    .pe-commentary-grip::before {
      content: ''; display: block; width: 1.65rem; height: 3px;
      border-radius: 2px; margin: auto; background: currentColor; opacity: .3;
    }
    .pe-commentary-grip:hover::before, .pe-commentary-grip:focus-visible::before { opacity: .8; }
    .pe-commentary-panel.pe-commentary-dragging .pe-commentary-grip { cursor: grabbing; }
    .pe-commentary-panel.pe-commentary-docked .pe-commentary-grip,
    .pe-commentary-panel.pe-commentary-completion .pe-commentary-grip { display: none; }
    .pe-commentary-title { display: none; }
    .pe-commentary-body { line-height: var(--book-note-leading); font-size: .94rem; padding-right: .9rem; }
    .pe-commentary-body p { margin: .15rem 0 .45rem; max-width: none; }
    .pe-commentary-controls {
      display: flex; flex-wrap: wrap; align-items: center; gap: .3rem;
      margin-top: .55rem; padding-top: .5rem; border-top: 1px solid #8883;
    }
    .pe-commentary-panel button, .pe-commentary-panel select {
      font: inherit; font-size: .78rem; color: inherit; background: transparent;
      border: 1px solid #8885; border-radius: .25rem; padding: .25rem .4rem;
      line-height: 1.25;
    }
    .pe-commentary-panel button { cursor: pointer; }
    .pe-commentary-panel button:hover:not(:disabled) { background: #8882; }
    .pe-commentary-panel button:disabled { opacity: .35; cursor: default; }
    .pe-commentary-panel button[hidden] { display: none !important; }
    .pe-commentary-panel .pe-commentary-close {
      border: 0; font-size: 1.15rem; line-height: 1; padding: .2rem .35rem; opacity: .75;
    }
    /* Keep the grip and close control in their own quiet upper band.
       These declarations follow the shared button rules intentionally. */
    .pe-commentary-panel.pe-commentary-guide .pe-commentary-head {
      top: -1.95rem; right: -.9rem;
    }
    .pe-commentary-panel.pe-commentary-guide .pe-commentary-grip {
      top: -1.95rem; width: 3rem; height: .85rem;
      border: 0; padding: 0; background: transparent;
    }
    .pe-commentary-panel select { max-width: 100%; min-width: 0; flex: 1 1 8rem; }
    html[data-book-theme="dark"] .pe-commentary-panel select option { background: #282d35; color: #e8e9ed; }
    .pe-commentary-panel .pe-commentary-action {
      color: var(--pe-note-accent); background: var(--pe-note-action-bg);
      border-color: var(--pe-note-accent); font-weight: 600;
    }
    .pe-commentary-status { font-size: .78rem; opacity: .75; margin: .3rem 0 0; }
    .pe-commentary-status:empty { display: none; }
    /* Formula highlights are reserved for ordinary commentary notes.
       An expansion instruction highlights only the actual clickable link. */
    .pe-node.pe-commentary-focus:not(.pe-commentary-expand) > .pe-step > .pe-conclusion,
    .pe-node.pe-commentary-focus.pe-leaf:not(.pe-commentary-expand) > .pe-conclusion {
      background: #8ca5c821; outline: 1px solid #8195ac88; border-radius: .15rem;
    }
    .pe-node.pe-commentary-focus > .pe-step > .pe-rule-row > .pe-right-label {
      color: inherit;
    }
    /* Color the mathematical glyph itself. No box, no layout change. */
    .proof-explorer-stage .pe-node.pe-commentary-expand
      > .pe-step > .pe-rule-row > .pe-right-label a[href^="#proof-expand-"] {
      color: #9a6207 !important; background: transparent;
      filter: drop-shadow(0 0 2px #c79a4655);
      cursor: zoom-in; opacity: 1;
    }
    html[data-book-theme="dark"] .proof-explorer-stage .pe-node.pe-commentary-expand
      > .pe-step > .pe-rule-row > .pe-right-label a[href^="#proof-expand-"] {
      color: #f5d477 !important;
      filter: drop-shadow(0 0 3px #f2c65b9c);
    }
    .proof-explorer-stage .pe-node.pe-commentary-expand
      > .pe-step > .pe-rule-row > .pe-right-label a[href^="#proof-expand-"] mjx-container,
    .proof-explorer-stage .pe-node.pe-commentary-expand
      > .pe-step > .pe-rule-row > .pe-right-label a[href^="#proof-expand-"] svg {
      color: inherit !important;
    }
    .proof-explorer-stage .pe-node.pe-commentary-expand
      > .pe-step > .pe-rule-row > .pe-right-label a[href^="#proof-expand-"]:hover,
    .proof-explorer-stage .pe-node.pe-commentary-expand
      > .pe-step > .pe-rule-row > .pe-right-label a[href^="#proof-expand-"]:focus-visible {
      filter: drop-shadow(0 0 4px #dca642cc); opacity: 1;
    }
    @media(max-width: 760px) {
      .pe-commentary-panel.pe-commentary-docked { max-height: 36vh; padding: 1.3rem 1rem .75rem; }
      .pe-commentary-guide.pe-commentary-docked { padding: 2.15rem 1.1rem .85rem; }
      .pe-commentary-panel.pe-commentary-guide.pe-commentary-docked .pe-commentary-head { top: -1.65rem; right: -.55rem; }
    }
  `;
  document.head.append(style);

  const read = (el, property) => el.style.getPropertyValue(property).trim();
  const button = (text, handler) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text; b.addEventListener('click', handler);
    return b;
  };
  const controllers = new WeakMap();

  // Lay out a proof and commentary as a single composition, in viewport
  // coordinates. This is pure geometry: it does not touch the DOM or
  // change the proof's scale. An impossible preference returns null.
  function composeCommentary(view, tree, target, card, preference) {
    const margin=20, gap=28;
    const L=view.left+margin,R=view.right-margin,T=view.top+margin,B=view.bottom-margin;
    const w=tree.right-tree.left,h=tree.bottom-tree.top,cw=card.width,ch=card.height;
    const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
    if (![L,R,T,B,w,h,cw,ch].every(Number.isFinite) || Math.min(w,h,cw,ch)<=0) return null;
    const ax=(target.left+target.right)/2-tree.left;
    const ay=(target.top+target.bottom)/2-tree.top;
    let tx,ty,x,y;
    if (['left-of-anchor','right-of-anchor','left-of-tree','right-of-tree'].includes(preference)) {
      const total=w+gap+cw;
      if(total>R-L || Math.max(h,ch)>B-T) return null;
      const left=L+(R-L-total)/2;
      const onLeft=preference.startsWith('left-');
      tx=left+(onLeft?cw+gap:0);
      x=onLeft?left:tx+w+gap;
      if(preference.endsWith('-of-tree')){
        // Both boxes share the canvas's vertical centerline, instead
        // of inheriting the height of the previously expanded tree.
        ty=(T+B-h)/2;
        y=(T+B-ch)/2;
      }else{
        ty=clamp(tree.top,T,B-h);
        y=clamp(ty+ay-ch/2,T,B-ch);
      }
    } else if (preference==='below-tree' || preference==='above-tree') {
      const total=h+gap+ch;
      if(total>B-T || Math.max(w,cw)>R-L) return null;
      const top=T+(B-T-total)/2;
      ty=top+(preference==='above-tree'?ch+gap:0);
      y=preference==='above-tree'?top:ty+h+gap;
      // Center the two horizontal extents together, even if the anchor
      // is eccentric. Preserve an anchor-relative offset where it fits.
      const offset=clamp(ax-cw/2,-cw/2,w-cw/2);
      const min=Math.min(0,offset),max=Math.max(w,offset+cw);
      if(max-min>R-L) return null;
      tx=L+(R-L-(max-min))/2-min;
      x=tx+offset;
    } else return null;
    return {x,y,dx:tx-tree.left,dy:ty-tree.top};
  }

  // The opening is intentionally symmetrical rather than anchored to the
  // eccentric MI expansion glyph. Raise the tree slightly and leave a
  // more generous gap above the note; center the pair on shorter screens.
  const openingGap=44;
  function composeOpeningCommentary(view, tree, card) {
    const margin=20, gap=openingGap;
    const w=tree.right-tree.left,h=tree.bottom-tree.top,cw=card.width,ch=card.height;
    const vw=view.right-view.left,vh=view.bottom-view.top;
    if(![w,h,cw,ch,vw,vh].every(Number.isFinite) ||
        Math.min(w,h,cw,ch)<=0 || Math.max(w,cw)>vw-2*margin ||
        h+gap+ch>vh-2*margin) return null;
    const cx=(view.left+view.right)/2;
    const centeredTop=Math.max(view.top+margin,(view.top+view.bottom-h)/2-16);
    const ty=centeredTop+h+gap+ch<=view.bottom-margin
      ? centeredTop : (view.top+view.bottom-h-gap-ch)/2;
    return {x:cx-cw/2,y:ty+h+gap,dx:cx-w/2-tree.left,dy:ty-tree.top};
  }

  // The dependency instruction belongs near its toolbar control. Fit the
  // proof around the note, prioritizing zoom and full-canvas centering.
  function composeDependencyCommentary(view, tree, card, button) {
    const margin=20, gap=28;
    const w=tree.right-tree.left,h=tree.bottom-tree.top;
    const cw=card.width,ch=card.height;
    const L=view.left+margin,R=view.right-margin,T=view.top+margin,B=view.bottom-margin;
    if(![L,R,T,B,w,h,cw,ch,button.right,button.bottom].every(Number.isFinite) ||
      Math.min(w,h,cw,ch)<=0 || cw>R-L || ch>B-T) return null;
    const x=Math.max(L,Math.min(R-cw,button.right-cw));
    const y=Math.max(T,button.bottom+8);
    if(y+ch>B) return null;
    // Exclude the card's rectangle, not its entire column. Prefer the
    // horizontal center of the whole canvas, with at most a modest
    // reduction from the largest non-overlapping scale.
    const cx=(L+R)/2,cy=(T+B)/2;
    const regions=[
      {l:L,r:x-gap,t:T,b:B},
      {l:L,r:R,t:y+ch+gap,b:B},
      {l:L,r:R,t:T,b:y-gap},
      {l:x+cw+gap,r:R,t:T,b:B}
    ];
    const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
    const candidates=regions.map(a=>({...a,ratio:Math.min(1,(a.r-a.l)/w,(a.b-a.t)/h)}))
      .filter(a=>a.r-a.l>=240&&a.b-a.t>=120&&Number.isFinite(a.ratio)&&a.ratio>0);
    if(!candidates.length) return null;
    const largest=Math.max(...candidates.map(a=>a.ratio));
    const minimum=largest*.85;
    let best=null;
    const eps=1e-8;
    for(const a of candidates){
      if(a.ratio<minimum-eps) continue;
      // Try the largest fit and the largest horizontally centered fit.
      // Also consider the minimum permitted scale: when exact centering
      // is impossible, it may bring the tree closer to the center.
      const centered=2*Math.min(cx-a.l,a.r-cx)/w;
      for(const ratio of new Set([a.ratio,Math.min(a.ratio,centered),minimum])){
        if(ratio<minimum-eps||ratio>a.ratio+eps) continue;
        const pw=w*ratio,ph=h*ratio;
        const treeX=clamp(cx-pw/2,a.l,a.r-pw);
        const treeY=clamp(cy-ph/2,a.t,a.b-ph);
        const dx=Math.abs(treeX+pw/2-cx),dy=Math.abs(treeY+ph/2-cy);
        if(!best||dx<best.dx-eps||
            (Math.abs(dx-best.dx)<=eps&&
              (ratio>best.ratio+eps||(Math.abs(ratio-best.ratio)<=eps&&dy<best.dy-eps))))
          best={x,y,ratio,treeX,treeY,dx,dy};
      }
    }
    return best;
  }

  // Guided steps describe visible proof states, not a history of button clicks.
  // Choose the latest authored state whose witness is present in the tree.
  // Undo, contraction, expansion of either symmetric branch, and Expand All
  // therefore all use the same transition rule.
  function guideIndex(meta, count, previous, dependenciesOpen = false) {
    for (let i = meta.length - 1; i >= 0; i--) {
      const m = meta[i];
      if (m.action === 'finish' && !dependenciesOpen) continue;
      if (m.anchor !== '-' && count(m.anchor) >= m.minimum) return i;
    }
    // A renderer fallback may expose no anchors at all.
    return previous;
  }

  function mount(stage) {
    const proof = stage.querySelector(':scope > .explorerderivation, :scope > .formalderivation');
    const id = proof && read(proof, '--explorer-id');
    if (!id) return null;
    const sources = [...document.querySelectorAll('.pe-commentary-source')]
      .filter(el => read(el, '--pe-commentary-id') === id);
    if (sources.length !== 1) return null; // absent or ambiguous: leave viewer alone
    const notes = [...sources[0].querySelectorAll('.pe-commentary-step')];
    if (!notes.length) return null;
    const guided = read(sources[0], '--pe-commentary-mode') === 'guide';
    const overlay = stage.closest('.proof-explorer-overlay');
    const toolbar = overlay?.querySelector('.proof-explorer-toolbar');
    const viewport = overlay?.querySelector('.proof-explorer-viewport');
    if (!overlay || !toolbar || !viewport) return null;

    const panel = document.createElement('aside');
    panel.className = 'pe-commentary-panel' + (guided ? ' pe-commentary-guide' : '');
    panel.setAttribute('aria-label', 'Proof commentary');
    panel.hidden = true;
    const inner = document.createElement('div'); inner.className = 'pe-commentary-inner';
    const head = document.createElement('div'); head.className = 'pe-commentary-head';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Choose commentary note');
    const content = document.createElement('div');
    const controls = document.createElement('div'); controls.className = 'pe-commentary-controls';
    const status = document.createElement('p'); status.className = 'pe-commentary-status';
    status.setAttribute('role', 'status');
    let index = 0;
    const visited = new Map(), placements = new Map(), manualPositions = new Map();
    let drag = null;
    let positionFrame = 0, allowUndock = false, recomposeOpening = false;
    let displayedIndex = -1, pendingReveal = false, fade = null, navigation = 0;
    let suppressDependencyRefresh = false;
    let openingZoomPending = guided && new URLSearchParams(location.search).get('proof-guide')==='1';
    let openingCameraSettled = false;
    // Keep an entry-scale reference for the dependency note so repeated
    // font/card/viewport measurements cannot progressively reduce zoom.
    let dependencyCamera = null;
    const motion = () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches && typeof panel.animate === 'function';

    const meta = notes.map((note, i) => {
      const [anchor, minimumText] = read(note, '--pe-note-anchor').split(':');
      const minimum = Number(minimumText || 1);
      const action = read(note, '--pe-note-action');
      const placement = read(note, '--pe-note-placement') || 'auto';
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = (i+1) + '/' + notes.length + ' · ' + (note.querySelector('.pe-commentary-title')?.textContent.trim() || 'Note');
      select.append(opt);
      return {anchor, action, placement, minimum: Number.isSafeInteger(minimum) && minimum > 0 ? minimum : 1};
    });
    function targets(anchor) {
      if (!anchor || anchor === '-') return [];
      return [...stage.querySelectorAll('.pe-node[data-pe-anchor]')]
        .filter(node => node.dataset.peAnchor === anchor);
    }
    function expansionLink(node) {
      return node?.querySelector(':scope > .pe-step > .pe-rule-row > .pe-right-label a[href^="#proof-expand-"]');
    }
    const deps = () => toolbar.querySelector('button[aria-label="Toggle theorem dependencies"]');
    const dependenciesOpen = () => deps()?.getAttribute('aria-expanded') === 'true';
    function highlightTargets(m) {
      if (m.action === 'remaining') {
        return [...stage.querySelectorAll('.pe-node')].filter(node=>expansionLink(node));
      }
      return targets(m.anchor);
    }
    function clearHighlights() {
      stage.querySelectorAll('.pe-commentary-focus, .pe-commentary-expand').forEach(node => node.classList.remove('pe-commentary-focus','pe-commentary-expand'));
      deps()?.classList.remove('pe-commentary-deps');
    }
    function resize() {
      requestAnimationFrame(() => {
        stage.proofExplorerSyncLines?.();
      });
    }
    // Retain a stable position whenever it remains within the viewport and
    // clear of the proof. Only relocate when necessary. In particular an
    // overview note is not a request to dock or recenter the proof.
    function position(reconsiderDock, makeRoom = false) {
      if (panel.hidden || drag) return;
      const docked=panel.classList.contains('pe-commentary-docked');
      if (docked && !reconsiderDock) return;
      const m=meta[index], nodes=highlightTargets(m);
      const sidebar=overlay.querySelector('.pe-dependency-panel');
      // Keep the conclusion alongside the dependency hierarchy, rather
      // than sending it to the opposite end of the proof canvas.
      if (guided && m.action==='finish' && dependenciesOpen() && sidebar && !sidebar.hidden) {
        panel.classList.remove('pe-commentary-docked');
        panel.classList.add('pe-commentary-completion');
        if(panel.parentElement!==sidebar) sidebar.append(panel);
        return;
      }
      if(panel.parentElement!==overlay) overlay.append(panel);
      panel.classList.remove('pe-commentary-completion');
      const tree=stage.querySelector('.pe-tree');
      const target=nodes.length===1
        ? (['expand','remaining'].includes(m.action)? expansionLink(nodes[0]):
            nodes[0].querySelector(':scope > .pe-step, :scope > .pe-conclusion')||nodes[0])
        : null;
      const old=panel.getBoundingClientRect();
      const dock=()=>{
        if (!panel.classList.contains('pe-commentary-docked')) {
          panel.classList.add('pe-commentary-docked');
          resize();
        }
      };
      panel.classList.remove('pe-commentary-docked');
      const o=overlay.getBoundingClientRect();
      let b=panel.getBoundingClientRect(), v=viewport.getBoundingClientRect();
      let p=tree?.getBoundingClientRect();
      const gap=14, margin=12;
      const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
      const place=c=>{
        panel.style.left=(c.x-o.left)+'px';
        panel.style.top=(c.y-o.top)+'px';
        placements.set(index,{x:c.x-o.left,y:c.y-o.top});
        if(docked) stage.proofExplorerSyncLines?.();
      };
      // A deliberately moved card is independent of proof pan/zoom.
      // Keep it in the available canvas, even when it overlaps the proof.
      // Per-note overrides preserve the author's default guide compositions.
      const manual=manualPositions.get(index);
      if(manual && v.width>=b.width+2*margin && v.height>=b.height+2*margin){
        place({x:clamp(o.left+manual.x,v.left+margin,v.right-margin-b.width),
               y:clamp(o.top+manual.y,v.top+margin,v.bottom-margin-b.height)});
        return;
      }
      if (m.action==='dependencies' && deps() && !dependenciesOpen()) {
        const t=deps().getBoundingClientRect(), bar=toolbar.getBoundingClientRect();
        if(guided && p){
          const saved=makeRoom ? stage.proofExplorerGetView?.() : null;
          if(makeRoom && (!saved || !stage.proofExplorerSetView || !stage.proofExplorerPanBy)){
            dock();return;
          }
          if(saved && (!dependencyCamera ||
              Math.abs(saved.scale-dependencyCamera.applied)>1e-5)){
            dependencyCamera={base:saved.scale,applied:saved.scale};
          }
          const base=saved ? dependencyCamera.base : 1;
          const factor=saved ? base/saved.scale : 1;
          const reference={left:p.left,top:p.top,
            right:p.left+p.width*factor,bottom:p.top+p.height*factor};
          const plan=composeDependencyCommentary(v,reference,b,t);
          if(!plan){dock();return;}
          if(saved){
            const scale=base*plan.ratio;
            if(scale<.5){dock();return;}
            if(Math.abs(scale-saved.scale)>1e-5)
              stage.proofExplorerSetView({...saved,scale});
            dependencyCamera.applied=scale;
            p=tree.getBoundingClientRect();
            // Re-measure after scaling; proof coordinates are in screen pixels.
            stage.proofExplorerPanBy(plan.treeX-p.left,plan.treeY-p.top);
          }
          // Subsequent deliberate camera movement is not overridden.
          place(plan);return;
        }
        const c={x:clamp(t.right-b.width,o.left+margin,o.right-margin-b.width),
                 y:Math.max(t.bottom,bar.bottom)+8};
        if(c.y+b.height<=o.bottom-margin){place(c);return;}
        dock();return;
      }
      if (!p || b.width>v.width-2*margin || b.height>v.height-2*margin ||
          viewport.clientWidth<620) {dock();return;}
      // Raise the initial guide zoom only once, after the actual proof and
      // note have been rendered. Fit the pair when space is constrained.
      if(openingZoomPending && index===0 && makeRoom){
        const saved=stage.proofExplorerGetView?.();
        if(saved && typeof stage.proofExplorerSetView==='function'){
          const ratio=Math.min(1.45/saved.scale,(v.width-40)/p.width,
            (v.height-40-openingGap-b.height)/p.height);
          if(Number.isFinite(ratio)&&ratio>0){
            if(Math.abs(ratio-1)>.0001){
              stage.proofExplorerSetView({...saved,scale:saved.scale*ratio});
              p=tree.getBoundingClientRect();
              b=panel.getBoundingClientRect();
              v=viewport.getBoundingClientRect();
            }
            // Keep the opening request until the post-mount layout pass.
            // A premature fit or measurement must not consume it.
            if(openingCameraSettled) openingZoomPending=false;
          }
        }
      }
      let t=target?.getBoundingClientRect() || p;
      const inside=c=>c.x>=v.left+margin && c.y>=v.top+margin &&
        c.x+b.width<=v.right-margin && c.y+b.height<=v.bottom-margin;
      const clear=c=>c.x+b.width<=p.left-gap || c.x>=p.right+gap ||
        c.y+b.height<=p.top-gap || c.y>=p.bottom+gap;
      const valid=c=>inside(c)&&clear(c);
      // Authored placement is a preference, not absolute screen
      // coordinates. On a step change a guide can translate its proof
      // to center the composition; passive updates never translate it.
      const preference=m.placement;
      const previous={x:old.left,y:old.top};
      if (preference==='previous' && !docked && valid(previous)) {
        place(previous);return;
      }
      const preferred=preference==='previous'?'left-of-anchor':preference;
      if (preferred!=='auto') {
        const adjacent = side => {
          const horizontal=guided&&index===0&&(side==='below-tree'||side==='above-tree')?p:t;
          const cx=clamp((horizontal.left+horizontal.right-b.width)/2,v.left+margin,v.right-margin-b.width);
          const vertical=side.endsWith('-of-tree')?p:t;
          const cy=clamp((vertical.top+vertical.bottom-b.height)/2,v.top+margin,v.bottom-margin-b.height);
          if(side==='left-of-anchor'||side==='left-of-tree') return {x:p.left-28-b.width,y:cy};
          if(side==='right-of-anchor'||side==='right-of-tree') return {x:p.right+28,y:cy};
          if(side==='below-tree') return {x:cx,y:p.bottom+(guided&&index===0?openingGap:28)};
          if(side==='above-tree') return {x:cx,y:p.top-28-b.height};
          return null;
        };
        if (guided && makeRoom && typeof stage.proofExplorerPanBy==='function') {
          const plan=guided&&index===0&&preferred==='below-tree'
            ? composeOpeningCommentary(v,p,b)
            : composeCommentary(v,p,t,b,preferred);
          if(plan) {
            stage.proofExplorerPanBy(plan.dx,plan.dy);
            p=tree.getBoundingClientRect();
            t=target?.getBoundingClientRect()||p;
            if(valid(plan)){place(plan);return;}
          }
        }
        // Keep a valid location during user movement; otherwise follow the
        // authored side relative to the tree without moving the proof.
        if(!makeRoom && !docked && valid(previous)){place(previous);return;}
        const c=adjacent(preferred);
        if(c && valid(c)){place(c);return;}
      }
      const saved=placements.get(index);
      if (saved) {
        const c={x:saved.x+o.left,y:saved.y+o.top};
        if(valid(c)){place(c);return;}
      }
      // Prefer keeping the previous note in place, especially for general
      // comments without a particular inference to point to.
      const current={x:old.left,y:old.top};
      if(!docked && valid(current)){place(current);return;}
      const centerX=clamp((t.left+t.right-b.width)/2,v.left+margin,v.right-margin-b.width);
      const centerY=clamp((t.top+t.bottom-b.height)/2,v.top+margin,v.bottom-margin-b.height);
      const candidates=[
        {x:p.right+gap,y:centerY},{x:p.left-gap-b.width,y:centerY},
        {x:centerX,y:p.bottom+gap},{x:centerX,y:p.top-gap-b.height}
      ].filter(valid);
      if(!candidates.length){dock();return;}
      const distance=c=>{
        const tx=(t.left+t.right)/2,ty=(t.top+t.bottom)/2;
        return (clamp(tx,c.x,c.x+b.width)-tx)**2+(clamp(ty,c.y,c.y+b.height)-ty)**2;
      };
      candidates.sort((a,b)=>distance(a)-distance(b));
      place(candidates[0]);
    }
    function setManualPosition(x,y){
      const o=overlay.getBoundingClientRect(),v=viewport.getBoundingClientRect();
      const b=panel.getBoundingClientRect(),margin=12;
      if(v.width<b.width+2*margin||v.height<b.height+2*margin)return false;
      x=Math.max(v.left+margin,Math.min(x,v.right-margin-b.width));
      y=Math.max(v.top+margin,Math.min(y,v.bottom-margin-b.height));
      const position={x:x-o.left,y:y-o.top};
      manualPositions.set(index,position);
      panel.style.left=position.x+'px';panel.style.top=position.y+'px';
      return true;
    }
    function stopDrag(){
      if(!drag)return;
      const pointerId=drag.pointerId;drag=null;
      panel.classList.remove('pe-commentary-dragging');
      if(grip.hasPointerCapture(pointerId))grip.releasePointerCapture(pointerId);
    }
    function restoreAutomaticPlacement(){
      stopDrag();manualPositions.delete(index);placements.delete(index);
      position(true,true);
    }
    function cancelFade() {
      if (fade) { fade.cancel(); fade = null; }
    }
    function conceal() {
      cancelFade();
      if (motion()) {
        // Keep a small amount of visual continuity through relocation.
        panel.style.opacity = '.4';
        pendingReveal = true;
      }
    }
    function reveal() {
      if (!pendingReveal || panel.hidden) return;
      pendingReveal = false;
      panel.style.opacity = '';
      if (motion()) fade = panel.animate(
        [{opacity:.4},{opacity:1}], {duration:250,easing:'ease-in-out'});
    }
    function schedulePosition(reconsiderDock = false, openingLayoutChanged = false) {
      allowUndock ||= reconsiderDock;
      recomposeOpening ||= openingLayoutChanged;
      if (positionFrame) return;
      positionFrame = requestAnimationFrame(() => {
        positionFrame = 0;
        const reconsider = allowUndock;
        const recompose = recomposeOpening && guided &&
          ((index===0 && meta[index].placement==='below-tree') ||
           (meta[index].action==='dependencies' && !dependenciesOpen())) &&
          !manualPositions.has(index) &&
          !panel.classList.contains('pe-commentary-docked');
        allowUndock = false;
        recomposeOpening = false;
        if(recompose && openingZoomPending) openingCameraSettled=true;
        position(reconsider,recompose);
        // Keep Back's snapshot consistent with the final opening camera.
        if(recompose && visited.has(index)){
          const saved=stage.proofExplorerCaptureGuideState?.();
          if(saved) visited.set(index,saved);
        }
        reveal();
      });
    }
    // Camera movements must not push an already positioned note around.
    // Note transitions and viewport resize still run authored placement.
    // The old note disappears with the old proof. The new note is revealed
    // only after it has been positioned, avoiding a visible spatial jump.
    stage.addEventListener('stch:proof-will-render', () => {
      if (panel.hidden || !motion()) return;
      navigation++;
      const opacity=Number(getComputedStyle(panel).opacity);
      cancelFade();
      fade = panel.animate([{opacity:Number.isFinite(opacity)?opacity:1},{opacity:.4}], {
        duration:150,easing:'ease-in-out',fill:'forwards'});
    });
    window.addEventListener('resize', () => schedulePosition(true,true));
    // Toolbar wrapping, inline math and font metrics can change the initial
    // composition after mount. Observe the actual card as well as the canvas.
    // ResizeObserver does not observe transforms, so pan/zoom and moving the
    // card itself do not invoke this first-step re-composition.
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => schedulePosition(false,true));
      observer.observe(viewport);
      observer.observe(panel);
    }
    function setOpen(open) {
      stopDrag();
      navigation++;
      cancelFade();
      pendingReveal = false;
      panel.style.opacity = '';
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (!open) {
        clearHighlights();
        if(panel.parentElement!==overlay) overlay.append(panel);
        panel.classList.remove('pe-commentary-completion');
        resize();
      } else { displayedIndex = -1; refresh(true); }
    }
    async function choose(i) {
      const nextIndex = Math.max(0, Math.min(notes.length - 1, i));
      if (nextIndex === index) return;
      const ticket = ++navigation;
      // Back from completion must restore the unopened dependency step,
      // including its highlighted control, even though its proof is the same.
      if(guided && dependenciesOpen() && meta[nextIndex].action!=='finish') {
        suppressDependencyRefresh=true;
        try { deps()?.click(); } finally { suppressDependencyRefresh=false; }
      }
      const saved=guided && visited.get(nextIndex);
      if(saved && stage.proofExplorerRestoreGuideState) {
        const live=stage.proofExplorerCaptureGuideState?.();
        if(live?.source!==saved.source) {
          // A real redraw already performs the outgoing transition. Do not
          // fade the card separately and then restart the same fade.
          const restored=await stage.proofExplorerRestoreGuideState(saved);
          if(restored || ticket!==navigation) return;
        }
      }
      if(ticket!==navigation || panel.hidden) return;
      if (motion()) {
        const opacity=Number(getComputedStyle(panel).opacity);
        cancelFade();
        fade=panel.animate([{opacity:Number.isFinite(opacity)?opacity:1},{opacity:.4}], {
          duration:150,easing:'ease-in-out',fill:'forwards'});
        try { await fade.finished; } catch (_) { /* superseded */ }
      }
      if(ticket!==navigation || panel.hidden) return;
      if(saved) stage.proofExplorerSetView?.(saved.view);
      index=nextIndex;
      refresh(false);
    }
    function backIndex() {
      if(!guided) return index-1;
      for(let i=index-1;i>=0;i--) if(visited.has(i)) return i;
      return -1;
    }
    const previous = button(guided ? '← Back' : '←', () => {
      const earlier=backIndex();
      if(earlier>=0) choose(earlier);
    });
    previous.setAttribute('aria-label','Previous note');
    const progress = document.createElement('span');
    progress.className = 'pe-commentary-progress';
    progress.setAttribute('aria-live','polite');
    const next = button('Next →', () => {
      if (index === notes.length-1) {
        setOpen(false);
        if(guided){
          // Completing the guide reveals the mathematical object itself,
          // without a separate congratulatory screen or another action.
          if(dependenciesOpen()) deps()?.click();
          stage.proofExplorerCenterComplete?.();
        }
      } else if(!guided) choose(index+1);
    });
    if(guided) next.classList.add('pe-commentary-finish');
    const locate = button('Locate', () => {
      const nodes = targets(meta[index].anchor);
      if (nodes.length !== 1) return;
      const n = nodes[0].querySelector(':scope > .pe-step, :scope > .pe-conclusion') || nodes[0];
      const b = n.getBoundingClientRect(), v = viewport.getBoundingClientRect();
      stage.proofExplorerPanBy?.(v.left+v.width/2-(b.left+b.width/2), v.top+v.height/2-(b.top+b.height/2));
    });
    const grip=button('',()=>{});
    grip.className='pe-commentary-grip';
    grip.setAttribute('aria-label','Move commentary');
    grip.title='Drag commentary. Double-click or press Home to restore automatic placement.';
    grip.addEventListener('pointerdown',event=>{
      if(event.button!==0||drag)return;
      if(panel.classList.contains('pe-commentary-docked')||panel.classList.contains('pe-commentary-completion'))return;
      event.preventDefault();event.stopPropagation();
      const rect=panel.getBoundingClientRect();
      drag={pointerId:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top};
      grip.setPointerCapture(event.pointerId);
      panel.classList.add('pe-commentary-dragging');
    });
    grip.addEventListener('pointermove',event=>{
      if(!drag||event.pointerId!==drag.pointerId)return;
      event.preventDefault();event.stopPropagation();
      setManualPosition(drag.left+event.clientX-drag.x,drag.top+event.clientY-drag.y);
    });
    for(const name of ['pointerup','pointercancel','lostpointercapture']){
      grip.addEventListener(name,event=>{
        if(!drag||event.pointerId!==drag.pointerId)return;
        event.stopPropagation();stopDrag();
      });
    }
    grip.addEventListener('dblclick',event=>{
      event.preventDefault();event.stopPropagation();restoreAutomaticPlacement();
    });
    grip.addEventListener('keydown',event=>{
      const offsets={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]};
      if(event.key==='Home'){
        event.preventDefault();event.stopPropagation();restoreAutomaticPlacement();
      }else if(offsets[event.key]){
        event.preventDefault();event.stopPropagation();
        const b=panel.getBoundingClientRect(),[dx,dy]=offsets[event.key];
        setManualPosition(b.left+dx,b.top+dy);
      }
    });
    const close = button('×', () => setOpen(false));
    close.className = 'pe-commentary-close';
    close.setAttribute('aria-label','Close commentary');
    const toggle = button('Commentary', () => setOpen(panel.hidden));
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Toggle proof commentary');

    function refresh(redrawn) {
      stopDrag();
      clearHighlights();
      if (panel.hidden) return;
      // Explicit Back restores a visited state; the next real redraw
      // (including Undo or Contract all) returns to proof-driven selection.
      if (redrawn) {
        navigation++;
        if (guided) {
          index = guideIndex(meta, anchor => targets(anchor).length, index, dependenciesOpen());
          if(targets(meta[index].anchor).length>=meta[index].minimum) {
            const saved=stage.proofExplorerCaptureGuideState?.();
            if(saved) visited.set(index,saved);
          }
        }
      }
      if (redrawn || displayedIndex !== index) {
        if(displayedIndex!==index || redrawn) dependencyCamera=null;
        conceal();
        displayedIndex = index;
      }
      const m = meta[index], found = highlightTargets(m);
      if (m.action === 'dependencies') {
        if (deps()?.getAttribute('aria-expanded') !== 'true') deps()?.classList.add('pe-commentary-deps');
      } else if (['expand','remaining'].includes(m.action)) {
        found.forEach(node => {
          if (expansionLink(node)) node.classList.add('pe-commentary-expand');
        });
      } else if (!['overview','finish'].includes(m.action) && !guided) {
        found.forEach(node => node.classList.add('pe-commentary-focus'));
      }
      notes.forEach((note,i) => {note.hidden = i !== index;});
      select.value = String(index);
      previous.disabled = backIndex()<0;
      previous.hidden = guided && previous.disabled;
      next.hidden = guided && m.action!=='finish';
      next.textContent = guided ? 'Finish introduction' :
        index===notes.length-1 ? 'Finish' : 'Next →';
      locate.disabled = found.length !== 1 || ['overview','dependencies'].includes(m.action);
      const link = found.length === 1 && expansionLink(found[0]);
      controls.hidden = false;
      progress.textContent = (index+1) + ' / ' + notes.length;
      status.hidden = guided || ['overview','dependencies'].includes(m.action);
      status.textContent = status.hidden || !m.anchor || m.anchor === '-' ? '' :
        found.length === 0 ? 'This part of the proof is not currently visible. Expand the relevant inference, or return to an earlier note.' :
        found.length > 1 ? 'This anchor occurs more than once in the current tree. Each occurrence is highlighted; choose an occurrence directly.' :
        m.action === 'expand' && !link ? 'No registered expansion is currently available at this inference.' : '';
      // Position before revealing the new card: no visible intermediate jump.
      position(true,true);
      if(guided && redrawn && visited.has(index)) {
        const saved=stage.proofExplorerCaptureGuideState?.();
        if(saved) visited.set(index,saved);
      }
      reveal();
    }
    select.addEventListener('change', () => choose(Number(select.value)));
    head.append(close);
    // Move the existing Lwarp HTML, rather than copying MathJax SVGs and IDs.
    notes.forEach(note => {note.hidden=true; content.append(note);});
    if (guided) controls.append(previous, progress, next);
    else controls.append(previous, select, next, locate);
    inner.append(grip, head, content, status, controls); panel.append(inner);
    overlay.append(panel);
    (toolbar.querySelector('.pe-toolbar-dependency-group') || toolbar).append(toggle);
    // The actual dependency panel is the last action in the guide.
    // Present the authored concluding note rather than abruptly dismissing it.
    deps()?.addEventListener('click', () => {
      if (guided && !panel.hidden && !suppressDependencyRefresh) refresh(true);
    });
    if (new URLSearchParams(location.search).get('proof-guide') === '1') {
      // The enhanced renderer has already positioned the tree. Do not
      // simulate a user Fit click here: the opening guide owns this camera.
      setOpen(true);
      // Re-evaluate the opening after the first browser layout, before
      // relying on its measured note and canvas dimensions.
      schedulePosition(false,true);
    }
    // A real user camera interaction always takes precedence over a
    // pending automatic opening zoom, including during startup.
    const relinquishOpeningZoom=()=>{ openingZoomPending=false; };
    viewport.addEventListener('wheel',relinquishOpeningZoom,{capture:true,passive:true});
    viewport.addEventListener('pointerdown',relinquishOpeningZoom,{capture:true});
    for(const name of ['Zoom in','Zoom out','Fit proof to window']){
      toolbar.querySelector('button[aria-label="'+name+'"]')?.addEventListener('click',relinquishOpeningZoom,true);
    }
    return {refresh};
  }

  document.addEventListener('stch:proof-rendered', event => {
    const stage = event.target;
    if (!stage.classList?.contains('proof-explorer-stage')) return;
    try {
      if (!controllers.has(stage)) controllers.set(stage, mount(stage));
      else controllers.get(stage)?.refresh(true);
    } catch (error) {
      // An optional explanation must never prevent mathematical exploration.
      console.warn('Proof Explorer commentary unavailable:', error);
    }
  });
})();
