import { html, render, useEffect, useRef, useState } from '/lib/preact.js';

const post = async (action, body = {}) => {
  const res = await fetch(`/api/do/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const reply = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(reply.error ?? 'Something went wrong. Please try again.');
};
const day = (d, o = { day: 'numeric', month: 'long' }) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });

// Voice. Free by default: the browser reads butler notes aloud.
let current = null;
function stop() {
  current?.audio?.pause();
  speechSynthesis.cancel();
  current?.done();
  current = null;
}
const canPlay = (item, use) => item.audio || (use.voice && item.from === 'butler');
function play(item, who, use, done) {
  stop();
  const me = current = { done };
  const end = () => { if (current === me) { current = null; done(); } };
  const read = () => {
    if (current !== me) return;
    const u = new SpeechSynthesisUtterance(item.speech ?? item.text);
    const hindi = /[\u0900-\u097F]/.test(u.text) || item.speech;
    u.lang = hindi ? 'hi-IN' : 'en-IN';
    const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === u.lang);
    if (voice) u.voice = voice;
    u.onend = u.onerror = end;
    speechSynthesis.speak(u);
  };
  if (!canPlay(item, use)) return read();
  me.audio = new Audio(item.audio ? `/api/audio/${item.audio}?as=${who}` : `/api/speak/${item.id}?as=${who}`);
  me.audio.onended = end;
  me.audio.onerror = read;
  me.audio.play().catch(() => {});
}

const Play = () => html`<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M5 2.5v15l13-7.5z"/></svg>`;
const Stop = () => html`<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="2"/></svg>`;
const Clip = () => html`<svg viewBox="0 0 20 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M14 7v10a4.5 4.5 0 0 1-9 0V6a3 3 0 0 1 6 0v10a1.300 1.300 0 0 1-2.600 0V8"/></svg>`;
const Mic = () => html`<svg viewBox="0 0 20 26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><rect x="6" y="1.5" width="8" height="14" rx="4" fill="currentColor"/><path d="M2 12a8 8 0 0 0 16 0M10 20v4"/></svg>`;

/** Bulbul: an original little helper, drawn here. Moods: listen, think, talk, happy, concern. */
function Bulbul({ two, mood = '' }) {
  const [dress, fold, scarf] = two ? ['#F2A48F', '#DD8672', '#FFD98A'] : ['#E58FB0', '#CB7198', '#9ED6C3'];
  const skin = '#EBC8AE', shade = '#D9AE93', ink = '#4A3540', hair = '#6A4C93', dark = '#573C7D';
  const sad = mood === 'concern';
  const lashes = (x, d) => html`<path d=${`M${x} 49l${-5 * d}-4M${x + 3 * d} 44l${-4 * d}-5M${x + 8 * d} 41l${-2 * d}-5`} stroke=${ink} stroke-width="2.4" stroke-linecap="round"/>`;
  return html`<svg class=${`bulbul ${mood}`} viewBox="0 0 160 170" aria-hidden="true">
    <ellipse cx="80" cy="165" rx="36" ry="4" fill="#00000014"/>
    <path d="M70 148v13q-8 0-9 4h16v-17zM90 148v13q8 0 9 4H83v-17z" fill=${shade}/>
    <path d="M59 107q-13 12-14 27" stroke=${skin} stroke-width="8" stroke-linecap="round" fill="none"/><path d="M42 128l8 2" stroke="#FFCB47" stroke-width="3" stroke-linecap="round"/>
    <g class="arm"><path d="M101 107q13 12 14 27" stroke=${skin} stroke-width="8" stroke-linecap="round" fill="none"/><path d="M110 130l8-2" stroke="#FFCB47" stroke-width="3" stroke-linecap="round"/></g>
    <path d="M64 98h32l3 20q14 16 20 33-39 10-78 0 6-17 20-33z" fill=${dress}/>
    <path d="M90 98h6l3 20q14 16 20 33-10 3-20 4 0-34-9-57z" fill=${fold}/>
    <path d="M42 148q38 10 76 0" stroke="#FFCB47" stroke-width="3" fill="none" stroke-linecap="round"/>
    <g fill="#fff" opacity=".8"><circle cx="66" cy="134" r="2"/><circle cx="80" cy="140" r="2"/><circle cx="80" cy="126" r="2"/><circle cx="95" cy="134" r="2"/></g>
    <g class="head-g">
      <path d="M44 32C24 52 28 92 42 104q14 4 16-6l-8-40zM116 32c20 20 16 60 2 72q-14 4-16-6l8-40z" fill=${dark}/>
      <g class="ear l"><path d="M43 50C28 30 12 28 8 36c-4 12 10 34 33 38z" fill=${skin}/><path d="M39 55C29 41 18 38 16 42c-2 8 9 21 23 25z" fill="#F7B7AE"/><circle cx="31" cy="73" r="3" fill="#FFCB47"/><path d="M26 84q5-12 10 0z" fill="#FFCB47"/></g>
      <g class="ear r"><path d="M117 50c15-20 31-22 35-14 4 12-10 34-33 38z" fill=${shade}/><path d="M121 55c10-14 21-17 23-13 2 8-9 21-23 25z" fill="#EFA59C"/><circle cx="129" cy="73" r="3" fill="#FFCB47"/><path d="M124 84q5-12 10 0z" fill="#FFCB47"/></g>
      <path d="M80 14c28 0 43 18 43 42 0 26-19 45-43 45S37 82 37 56c0-24 15-42 43-42z" fill=${skin}/>
      <path d="M105 24c12 8 18 19 18 32 0 26-19 45-43 45 26-9 36-42 25-77z" fill=${shade} opacity=".45"/>
      <circle cx="80" cy="7" r="12" fill=${dark}/><path d="M36 58C32 24 54 8 80 9s48 15 44 49C118 38 100 26 80 20 60 26 42 38 36 58z" fill=${hair}/>
      <g transform="translate(108 20)"><g fill="#fff"><circle cx="0" cy="-6" r="5"/><circle cx="6" cy="-1" r="5"/><circle cx="4" cy="6" r="5"/><circle cx="-4" cy="6" r="5"/><circle cx="-6" cy="-1" r="5"/></g><circle r="4" fill="#FFCB47"/></g>
      <circle cx="80" cy="33" r="3" fill="#C23D66"/>
      <ellipse cx="48" cy="75" rx="9" ry="5" fill="#F3A0A0" opacity=".8"/><ellipse cx="112" cy="75" rx="9" ry="5" fill="#F3A0A0" opacity=".8"/>
      <g class="eye"><circle cx="60" cy="56" r="14.5" fill="#fff"/><g class="pupil"><circle cx="62" cy="57" r="10" fill="#7A5A3C"/><circle cx="62" cy="57" r="6" fill="#2F2028"/><circle cx="66" cy="52" r="3.4" fill="#fff"/></g><path d="M46 53q4-12 15-12 9 0 13 8" stroke=${ink} stroke-width="3" stroke-linecap="round" fill="none"/>${lashes(47, 1)}</g>
      <g class="eye"><circle cx="100" cy="56" r="14.5" fill="#fff"/><g class="pupil"><circle cx="98" cy="57" r="10" fill="#7A5A3C"/><circle cx="98" cy="57" r="6" fill="#2F2028"/><circle cx="102" cy="52" r="3.4" fill="#fff"/></g><path d="M114 53q-4-12-15-12-9 0-13 8" stroke=${ink} stroke-width="3" stroke-linecap="round" fill="none"/>${lashes(113, -1)}</g>
      ${sad && html`<path d="M50 35q8-6 17-7M110 35q-8-6-17-7" stroke=${dark} stroke-width="2.6" stroke-linecap="round" fill="none"/>`}
      <path d="M77 71q3 4 6 0" stroke="#C08D74" stroke-width="2.6" stroke-linecap="round" fill="none"/>
      ${mood === 'talk' ? html`<ellipse class="mouth" cx="80" cy="85" rx="7" ry="5" fill="#B8405E"/>`
        : mood === 'happy' ? html`<path d="M66 80q14 4 28 0-3 14-14 14t-14-14z" fill="#B8405E"/><path d="M71 82q9 2 18 0v3H71z" fill="#fff"/>`
        : sad ? html`<path d="M72 88q8-6 16 0" stroke="#B8405E" stroke-width="3.2" stroke-linecap="round" fill="none"/>`
        : html`<path d="M69 82q11 9 22 0" stroke="#B8405E" stroke-width="3.2" stroke-linecap="round" fill="none"/>`}
    </g>
    <path d="M60 101q20 9 40 0l1 8q-21 8-42 0z" fill=${scarf}/><path d="M92 107q12 16 9 38-7 2-10-1 2-20-8-34z" fill=${scarf}/>
    ${mood === 'happy' && html`<g class="sparkles" fill="#FFCB47"><path d="M24 95l2.7 6.3 6.3 2.7-6.3 2.7-2.7 6.3-2.7-6.3-6.3-2.7 6.3-2.7z"/><path d="M140 95l2.1 4.9 4.9 2.1-4.9 2.1-2.1 4.9-2.1-4.9-4.9-2.1 4.9-2.1z"/><path d="M20 12l1.8 4.2 4.2 1.8-4.2 1.8-1.8 4.2-1.8-4.2-4.2-1.8 4.2-1.8z"/><path d="M138 5l2.7 6.3 6.3 2.7-6.3 2.7-2.7 6.3-2.7-6.3-6.3-2.7 6.3-2.7z"/></g>`}
  </svg>`;
}

/** Adds a link or a file. The helper reads it, and asks before sending it to anyone. */
function Attach({ v, use, types, close }) {
  const english = v.me.lang === 'en';
  const [url, setUrl] = useState('');
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      let id;
      if (file) {
        const res = await fetch(`/api/file?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
        const reply = await res.json();
        if (!res.ok) throw new Error(reply.error);
        id = reply.id;
      }
      post('attach', { as: v.me.id, ...(id ? { file: id } : { url }) }).catch(() => {});
      close();
    } catch (x) { setError(x.message); setBusy(false); }
  }
  return html`<form class="say compose" onSubmit=${send}><b>${english ? 'Add a link or a file' : 'Link ya file dein'}</b>
    ${!file && html`<label>${english ? 'Link' : 'Link'}<input type="url" placeholder="https://" value=${url} onInput=${(e) => setUrl(e.target.value)}/></label>`}
    ${!url && html`<label>${english ? 'Or a photo, PDF or Word file' : 'Ya photo, PDF ya Word file'}<input type="file" accept=${types} onChange=${(e) => setFile(e.target.files[0] ?? null)}/></label>`}
    <small>${use.mind ? (english ? 'I read it and ask you before sending it to anyone. Files go to Sarvam to be read, and it can keep them for up to 8 days.' : 'Main padhkar aapse poochungi, phir hi kisi ko bhejungi. File padhne ke liye Sarvam ko jaati hai, jo use 8 din tak rakh sakta hai.') : 'Links and text files only. Photos, PDFs and Word files need Sarvam’s “Understanding” switched on.'}</small>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    <div class="row"><button class="main grow" disabled=${busy || (!url.trim() && !file)}>${english ? 'Read it' : 'Padhiye'}</button><button type="button" class="plain" onClick=${close}>${english ? 'Cancel' : 'Rehne dein'}</button></div></form>`;
}

/** Records a note, or takes typed words. Sends nothing until Send is pressed. */
function Composer({ voice, sample, use, submit, cancel, listening, action = 'Send' }) {
  const [text, setText] = useState('');
  const [state, setState] = useState('idle');
  const [take, setTake] = useState(null);
  const [error, setError] = useState('');
  const rec = useRef(null);
  const root = useRef(null);
  useEffect(() => () => { rec.current?.close(); listening?.(false); }, []);
  useEffect(() => { listening?.(state === 'recording'); }, [state]);
  useEffect(() => { // Keeps Send in view without moving the page.
    const box = root.current.closest('.body');
    if (!box) return;
    const below = root.current.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + 12;
    if (below > 0) box.scrollTop += below;
  }, [take, error, voice]);

  async function record() {
    setError(''); setTake(null); stop();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return setError('The microphone isn’t available. Type the words instead.'); }
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    const context = new AudioContext();
    const meter = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(meter);
    const samples = new Float32Array(meter.fftSize);
    let loud = 0;
    const timer = setInterval(() => {
      meter.getFloatTimeDomainData(samples);
      if (Math.sqrt(samples.reduce((n, x) => n + x * x, 0) / samples.length) > 0.01) loud++;
    }, 100);
    // Free speech-to-text, where the browser has it (Chrome sends the sound to Google).
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    let listener = null;
    if (!use.voice && Recognition) {
      listener = new Recognition();
      Object.assign(listener, { lang: 'hi-IN', continuous: true, interimResults: true });
      listener.onresult = (e) => setText([...e.results].map((r) => r[0].transcript).join(' ').trim());
      listener.onerror = () => {};
      try { listener.start(); } catch { listener = null; }
    }
    const limit = setTimeout(() => recorder.state === 'recording' && recorder.stop(), 30_000);
    const close = () => { clearInterval(timer); clearTimeout(limit); listener?.stop(); stream.getTracks().forEach((t) => t.stop()); if (context.state !== 'closed') context.close(); };
    let left = false;
    rec.current = { stop: () => recorder.stop(), close: () => { left = true; if (recorder.state === 'recording') recorder.stop(); close(); } };
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      close();
      if (left) return;
      if (loud < 3) { setState('idle'); return setError('I couldn’t hear anything. Try again closer to the microphone, or type.'); }
      try {
        setState('busy');
        const blob = new Blob(chunks, { type: recorder.mimeType });
        const res = await fetch('/api/audio', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
        const { id, error } = await res.json();
        if (!res.ok) throw new Error(error);
        setTake({ id, url: URL.createObjectURL(blob) });
        if (use.voice) {
          const heard = await (await fetch(`/api/transcribe/${id}`, { method: 'POST' })).json();
          if (heard.error) setError(heard.error); else setText(heard.text);
        }
      } catch (e) { setError(e.message); }
      setState('idle');
    };
    recorder.start();
    setText(''); setState('recording');
  }
  async function send() {
    setState('busy');
    try { await submit({ text: text.trim(), audio: take?.id }); }
    catch (e) { setError(e.message); setState('idle'); }
  }
  return html`<div class="compose" ref=${root}>
    ${voice && html`<button class=${`record ${state === 'recording' ? 'on' : ''}`} disabled=${state === 'busy'} aria-label=${state === 'recording' ? 'Stop recording' : 'Record'} onClick=${() => (state === 'recording' ? rec.current.stop() : record())}>${state === 'recording' ? html`<${Stop}/>` : html`<${Mic}/>`}</button>`}
    ${take && html`<audio controls src=${take.url} style="width:100%"></audio>`}
    <label>${voice ? (take ? 'Words heard (correct them if needed)' : action === 'Send' ? 'Or type the words, and the browser will speak them' : 'Or type it') : 'Your message'}
      <textarea value=${text} onInput=${(e) => setText(e.target.value)}></textarea></label>
    ${sample && !take && state === 'idle' && html`<button onClick=${() => setText(sample)}>Use a sample answer</button>`}
    ${take && !text && html`<small>Without words, the note is still sent, but Bulbul can’t remember anything from it.</small>`}
    ${error && html`<p class="error" role="alert">${error}</p>`}
    <div class="row"><button class="main grow" disabled=${state !== 'idle' || (!text.trim() && !take)} onClick=${send}>${action}</button><button class="plain" onClick=${cancel}>Cancel</button></div>
  </div>`;
}

function DetailsForm({ member, submit, skip, cancel = 'Cancel' }) {
  const [form, setForm] = useState({ birthday: member?.birthday ?? '', anniversary: member?.anniversary ?? '', gender: member?.gender ?? '' });
  const [error, setError] = useState('');
  const field = (name) => ({ value: form[name], onInput: (e) => setForm({ ...form, [name]: e.target.value }) });
  return html`<form class="compose" onSubmit=${(e) => { e.preventDefault(); submit(form).catch((x) => setError(x.message)); }}>
    <small>People in your homes can see these dates.</small>
    <label>Birthday<input type="date" ...${field('birthday')}/></label>
    <label>Anniversary (if any)<input type="date" ...${field('anniversary')}/></label>
    <label>Gender<select ...${field('gender')}><option value="">Not set</option><option value="male">Male</option><option value="female">Female</option></select></label>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    <div class="row"><button class="main grow">Save</button><button type="button" class="plain" onClick=${skip}>${cancel}</button></div>
  </form>`;
}

const WAVE = [40, 70, 95, 60, 35, 80, 100, 55, 75, 45, 90, 65, 30, 70, 50, 85, 40, 60];
function Message({ item, v, use, ask, attach, talk, talking, listening }) {
  const [writing, setWriting] = useState(null);
  const open = item.choices && !item.picked;
  const act = (choice, extra) => post('act', { as: v.me.id, item: item.id, choice, ...extra });
  const side = item.from === 'me' ? 'me' : item.from === 'butler' ? '' : 'other';
  const label = item.choices?.find((c) => c.id === item.picked)?.label;
  return html`<div class=${`msg ${side} ${item.kind} ${item.urgent ? 'urgent' : ''} ${open ? 'open' : ''}`}>
    ${side === 'other' && html`<span class="who">${item.fromName}</span>`}
    ${item.kind === 'voice' && html`<div class=${`player ${talking ? 'playing' : ''}`}>
      <button aria-label=${talking ? 'Stop' : 'Play voice note'} onClick=${() => talk(item)}>${talking ? html`<${Stop}/>` : html`<${Play}/>`}</button>
      <span class="wave">${WAVE.map((h) => html`<i style=${`height:${h}%`}></i>`)}</span></div>`}
    ${item.text}
    ${item.options && html`<ol class="options">${item.options.map((o) => html`<li><b>${o.name}</b>${o.detail && html`<br/><small>${o.detail}</small>`}</li>`)}</ol>`}
    ${item.lines && html`<ul>${item.lines.map((l) => html`<li>${l}</li>`)}</ul>`}
    ${item.sources && html`<details><summary>Where I got this</summary>${item.sources.map((s) => html`<p>${s.text}<br/><small>${s.source}${s.day ? `, ${day(s.day)}` : ''}</small></p>`)}</details>`}
    ${open && item.kind === 'details' && html`<${DetailsForm} member=${v.me} cancel="Skip" submit=${(f) => act('save', f)} skip=${() => ask(act('later'))}/>`}
    ${item.link && html`<p><a class="link" href=${item.link.url} target="_blank" rel="noreferrer">${item.link.label}</a></p>`}
    ${item.file && html`<p><a class="link" href=${`/api/file/${item.file.id}?as=${v.me.id}`}>${item.file.name}</a></p>`}
    ${open && item.kind !== 'details' && (writing
      ? html`<${Composer} voice=${writing !== 'message'} key=${writing} sample=${item.sample} listening=${listening} use=${use} submit=${(x) => act(writing, x)} cancel=${() => setWriting(null)}/>`
      : html`<div class="choices">${item.choices.map((c) => html`<button class=${c.id === 'later' && item.choices.length > 1 ? 'quiet' : ''} onClick=${() => (c.id === 'attach' ? attach() : ['voice', 'message', 'note'].includes(c.id) ? setWriting(c.id) : ask(act(c.id)))}>${c.label}</button>`)}</div>`)}
    ${label && !['voice', 'message', 'note', 'save'].includes(item.picked) && html`<span class="picked">${label}</span>`}
  </div>`;
}

function Chat({ v, use, types, ask, talk, playing, listening }) {
  const [text, setText] = useState('');
  const [talking, setTalking] = useState(false);
  const [adding, setAdding] = useState(false);
  const box = useRef(null);
  useEffect(() => { box.current.scrollTop = box.current.scrollHeight; }, [v.feed.length, v.thinking]);
  let last = null;
  const english = v.me.lang === 'en';
  return html`<div class="body" ref=${box} aria-live="polite">
      ${!v.feed.length && html`<div class="msg">${v.homes.length ? 'Add your family in the Family tab. I’ll start once someone joins.' : 'Create a home in the Family tab, and I’ll get to work.'}</div>`}
      ${v.feed.map((item) => { const fresh = item.day !== last; last = item.day; return html`${fresh && html`<div class="day" key=${item.day}>${day(item.day)}</div>`}
        <${Message} key=${item.id} item=${item} v=${v} use=${use} ask=${ask} attach=${() => { setTalking(false); setAdding(true); }} talk=${talk} listening=${listening} talking=${playing === item.id}/>`; })}
      ${v.thinking && html`<div class="msg">Thinking…</div>`}
    </div>
    ${adding && html`<${Attach} v=${v} use=${use} types=${types} close=${() => setAdding(false)}/>`}
    ${talking && html`<div class="say"><b>${v.replyTo ? (english ? `Your reply to ${v.replyTo}` : `${v.replyTo} ko jawaab`) : (english ? 'Talk to Bulbul' : 'Bulbul se baat karein')}</b><${Composer} voice listening=${listening} use=${use} sample=${v.feed.findLast((i) => i.kindOfCard === 'reply' && i.choices && !i.picked)?.sample} submit=${(x) => post('chat', { as: v.me.id, ...x }).then(() => setTalking(false))} cancel=${() => setTalking(false)}/></div>`}
    ${!!v.homes.length && !talking && !adding && html`<form class="bottom" onSubmit=${(e) => { e.preventDefault(); if (text.trim()) { ask(post('chat', { as: v.me.id, text })); setText(''); } }}>
      <input aria-label="Ask Bulbul" onFocus=${() => listening(true)} onBlur=${() => listening(false)} placeholder=${v.replyTo ? (english ? `Reply to ${v.replyTo}` : 'Jawaab dein') : english ? 'Ask Bulbul' : 'Poochiye'} value=${text} onInput=${(e) => setText(e.target.value)}/>
      ${text.trim() ? html`<button class="main">Send</button>` : html`<button type="button" class="mic" aria-label=${english ? 'Add a link or file' : 'Link ya file dein'} onClick=${() => setAdding(true)}><${Clip}/></button><button type="button" class="main mic" aria-label=${english ? 'Speak' : 'Boliye'} onClick=${() => setTalking(true)}><${Mic}/></button><button type="button" onClick=${() => ask(post('next', { as: v.me.id }))}>${english ? 'What’s next?' : 'Aur kuch?'}</button>`}
    </form>`}`;
}

function AddPerson({ v, home, relations, done, ask }) {
  const categories = [...new Set(Object.values(relations).map((r) => r.category))];
  const [category, setCategory] = useState(categories[0]);
  const [type, setType] = useState('');
  const taken = home.members.filter((m) => m.status !== 'declined').map((m) => m.id);
  return html`<div class="card"><h3>Add someone</h3>
    <b>Category</b><div class="pick">${categories.map((c) => html`<button aria-pressed=${c === category} onClick=${() => { setCategory(c); setType(''); }}>${c}</button>`)}</div>
    <b>Relationship</b><div class="pick">${Object.entries(relations).filter(([, r]) => r.category === category).map(([t]) => html`<button aria-pressed=${t === type} onClick=${() => setType(t)}>${t}</button>`)}</div>
    ${type && html`<b>Choose a contact</b>${v.contacts.filter((c) => !taken.includes(c.id)).map((c) => html`<div class="person" key=${c.id}><span class="face">${c.name[0]}</span><div>${c.name}<br/><small>+91 ${c.phone}</small></div>
      <button class="main" aria-label=${`Invite ${c.name}`} onClick=${() => ask(post('invite', { as: v.me.id, home: home.id, to: c.id, type })).then((ok) => ok && done())}>Invite</button></div>`)}`}
    <button class="plain" onClick=${done}>Cancel</button></div>`;
}

function Family({ v, relations, ask, go }) {
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(null);
  const [editing, setEditing] = useState(null);
  const [another, setAnother] = useState(false);
  return html`<div class="body">
    ${v.homes.map((h) => html`<h2 key=${h.id}>${h.name}</h2>
      ${h.members.map((m) => html`<div class="card" key=${m.id}><div class="person"><span class="face">${m.name[0]}</span>
        <div><b>${m.id === v.me.id ? 'You' : m.name}</b><br/><small>${m.status === 'accepted' ? [m.relation, m.birthday ? `birthday ${day(m.birthday)}` : m.id !== v.me.id && 'birthday not added yet', m.anniversary && `anniversary ${day(m.anniversary)}`].filter(Boolean).join(', ') : `${m.relation}, ${m.status === 'invited' ? 'waiting for an answer' : 'said no'}`}</small></div>
        ${m.status === 'accepted' && m.id !== v.me.id && html`<button class="main" onClick=${() => ask(post('contact', { as: v.me.id, to: m.id })).then((ok) => ok && go('Bulbul'))}>Reach</button>`}</div>
        ${m.id === v.me.id && (editing === m.id ? html`<${DetailsForm} member=${m} submit=${(f) => post('details', { as: v.me.id, ...f }).then(() => setEditing(null))} skip=${() => setEditing(null)}/>` : html`<button class="plain" onClick=${() => setEditing(m.id)}>Edit my dates</button>`)}
      </div>`)}
      ${adding === h.id ? html`<${AddPerson} v=${v} home=${h} relations=${relations} ask=${ask} done=${() => setAdding(null)}/>` : html`<button class="main" onClick=${() => setAdding(h.id)}>Add someone</button>`}`)}
    ${!v.homes.length || another ? html`<form class="card" onSubmit=${(e) => { e.preventDefault(); ask(post('createHome', { as: v.me.id, name })).then((ok) => { if (ok) { setName(''); setAnother(false); } }); }}>
      <h2>Create a home</h2><label>Name<input value=${name} placeholder="Sharmas" onInput=${(e) => setName(e.target.value)}/></label><button class="main">Create home</button></form>`
      : html`<button class="plain" onClick=${() => setAnother(true)}>Create another home</button>`}
  </div>`;
}

function Notes({ v, ask }) {
  const about = Object.groupBy(v.memories, (m) => m.name);
  return html`<div class="body"><h2>Notes</h2><small>What Bulbul remembers for you. Only you can see this.</small>
    ${!v.memories.length && html`<p>Nothing yet. I save the main points when someone replies to you.</p>`}
    ${Object.entries(about).map(([name, list]) => html`<div class="card" key=${name}><h3>${name}</h3>
      ${list.map((m) => html`<div class="person" key=${m.id}><div>${m.text}<br/><small>${m.text.includes(m.source) ? '' : `“${m.source}”, `}saved ${day(m.day)}${m.due ? html`<br/><b>Reminder: ${day(m.due)}</b>` : ''}${m.todo ? html`<br/><b>${m.todo === 'open' ? 'To do' : 'Done'}</b>` : ''}</small></div><button class="plain" aria-label=${`Forget: ${m.text}`} onClick=${() => ask(post('forget', { as: v.me.id, id: m.id }))}>Forget</button></div>`)}</div>`)}
  </div>`;
}

function Tracks({ v, ask, use, repeats, listening }) {
  const people = [...new Map(v.homes.flatMap((h) => h.members).filter((m) => m.status === 'accepted' && m.id !== v.me.id).map((m) => [m.id, m])).values()];
  const [mode, setMode] = useState('list');
  const [f, setF] = useState(null);
  const field = (name) => ({ value: f[name], onInput: (e) => setF({ ...f, [name]: e.target.value }) });
  const blank = { who: '', name: '', question: '', date: v.today, repeat: 'once' };
  const top = useRef(null);
  useEffect(() => { if (top.current) top.current.scrollTop = 0; }, [mode]);
  async function read({ text }) {
    if (!text) throw new Error('I couldn’t make out any words. Type them instead.');
    const res = await fetch('/api/draft-track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ as: v.me.id, text }) });
    const draft = await res.json();
    if (!res.ok) throw new Error(draft.error);
    setF({ ...blank, ...draft }); setMode('form');
  }
  return html`<div class="body" ref=${top}><h2>Tracks</h2>
    ${mode === 'list' && html`<p>Tell me what to remind you about, and when.</p>
      <button class="main speak" onClick=${() => setMode('voice')}><${Mic}/>Record a reminder</button><button class="plain" onClick=${() => { setF(blank); setMode('form'); }}>Type it instead</button>
      <h3>Coming up</h3>
      ${!v.upcoming.length && html`<p>No reminders yet.</p>`}
      ${v.upcoming.map((u) => html`<div class="card track" key=${u.id}><div class="when"><b>${day(u.date, { day: 'numeric' })}</b>${day(u.date, { month: 'short' })}</div><div><b>${u.text}</b><br/><small>${day(u.date, { weekday: 'long' })}, ${u.repeat}</small>
        ${u.kind !== 'family' && html`<div class="row"><input class="grow" type="date" aria-label=${`Date for ${u.text}`} min=${v.today} value=${u.date} onChange=${(e) => e.target.value && ask(post('moveReminder', { as: v.me.id, id: u.id, date: e.target.value }))}/>
          <button class="plain" aria-label=${`${u.kind === 'todo' ? 'Done' : 'Remove'}: ${u.text}`} onClick=${() => ask(post({ track: 'removeTrack', todo: 'finishTodo' }[u.kind] ?? 'forget', { as: v.me.id, id: u.id }))}>${u.kind === 'todo' ? 'Done' : 'Remove'}</button></div>`}</div></div>`)}`}
    ${mode === 'voice' && html`<p>For example: “Papa se roz ghar ke construction ke baare mein poochna”.</p>
      <${Composer} voice listening=${listening} use=${use} action="Next" sample="Papa se roz ghar ke construction ke baare mein poochna" submit=${read} cancel=${() => setMode('list')}/>`}
    ${mode === 'form' && html`<p>Check the details before saving.</p><form class="card" onSubmit=${(e) => { e.preventDefault(); ask(post('addTrack', { as: v.me.id, ...f })).then((ok) => ok && setMode('list')); }}>
      <label>What about?<input ...${field('name')} placeholder="construction of my home"/></label>
      <label>Ask someone?<select ...${field('who')}><option value="">No, just remind me</option>${people.map((p) => html`<option value=${p.id}>${p.name}${p.relation ? ` (${p.relation})` : ''}</option>`)}</select></label>
      <label>Date<input type="date" min=${v.today} ...${field('date')}/></label>
      <label>Repeat<select ...${field('repeat')}>${Object.entries(repeats).map(([id, t]) => html`<option value=${id}>${t[0].toUpperCase() + t.slice(1)}</option>`)}</select></label>
      ${f.who && html`<label>The question (optional)<input ...${field('question')} placeholder="Ghar ka kaam kahan tak pahuncha?"/></label>`}
      <div class="row"><button class="main grow">Save reminder</button><button type="button" class="plain" onClick=${() => setMode('list')}>Cancel</button></div></form>`}
  </div>`;
}

function Login({ ask }) {
  const [f, setF] = useState({ name: 'Madhav', phone: '98000 00001', code: '' });
  const [sent, setSent] = useState(false);
  const field = (name) => ({ value: f[name], onInput: (e) => setF({ ...f, [name]: e.target.value }) });
  return html`<form class="body welcome" onSubmit=${(e) => { e.preventDefault(); if (!sent) setSent(true); else ask(post('login', f)); }}>
    <${Bulbul} mood="happy"/><h2>Hello, I’m Bulbul</h2><p>I remember your family’s dates, ask how everyone is, and bring you their replies.</p>
    <label>Your name<input ...${field('name')}/></label><label>Phone number<input inputmode="tel" ...${field('phone')}/></label>
    ${sent && html`<label>Code (the demo code is 123456)<input inputmode="numeric" ...${field('code')}/></label>`}
    <button class="main">${sent ? 'Log in' : 'Send code'}</button></form>`;
}

function Phone({ v, two, state, ask }) {
  const [tab, setTab] = useState('Bulbul');
  const [listening, setListening] = useState(false);
  const [playing, setPlaying] = useState(null);
  useEffect(() => stop, []);
  const talk = (item) => {
    if (playing === item.id) return stop();
    play(item, v.me.id, state.use, () => setPlaying(null));
    setPlaying(item.id);
  };
  const speaking = v.feed.find((i) => i.id === playing)?.from === 'butler';
  const mood = listening ? 'listen' : speaking ? 'talk' : v.thinking ? 'think' : v.feed.slice(-4).findLast((i) => i.mood)?.mood ?? '';
  const as = { as: v.me.id };
  return html`<div class=${`phone ${two ? 'two' : ''}`}>
    ${!v.me.loggedIn ? html`<${Login} ask=${ask}/>` : html`
      <div class="head"><${Bulbul} two=${two} mood=${mood}/>
        <div><h2>${state.helper}</h2><p>${v.me.name.split(' ')[0]}’s helper</p><small>${day(v.today, { weekday: 'long', day: 'numeric', month: 'long' })}</small></div>
        <button aria-label="Change Bulbul’s language" onClick=${() => ask(post('lang', { ...as, lang: v.me.lang === 'en' ? 'hi' : 'en' }))}>${v.me.lang === 'en' ? 'English' : 'Hinglish'}</button></div>
      ${v.invitations.map((i) => html`<div class="body" style="flex:none" key=${i.id}><div class="card"><h3>${i.by} invites you to ${i.name}</h3>
        <small>Bulbul will pass on questions from people in this home. What you send, and the main points from it, including about your health, go to the person who asked. You can always say “Abhi nahi”.</small>
        <div class="row"><button class="main grow" onClick=${() => ask(post('respond', { ...as, home: i.id, accept: true }))}>Accept</button><button onClick=${() => ask(post('respond', { ...as, home: i.id, accept: false }))}>No thanks</button></div></div></div>`)}
      ${tab === 'Bulbul' && html`<${Chat} v=${v} types=${state.fileTypes} use=${state.use} ask=${ask} talk=${talk} playing=${playing} listening=${setListening}/>`}
      ${tab === 'Family' && html`<${Family} v=${v} relations=${state.relations} ask=${ask} go=${setTab}/>`}
      ${tab === 'Notes' && html`<${Notes} v=${v} ask=${ask}/>`}
      ${tab === 'Tracks' && html`<${Tracks} v=${v} ask=${ask} use=${state.use} repeats=${state.repeats} listening=${setListening}/>`}
      <nav class="tabs">${['Bulbul', 'Family', 'Notes', 'Tracks'].map((t) => html`<button aria-current=${t === tab ? 'page' : null} onClick=${() => setTab(t)}>${t}</button>`)}</nav>`}
    ${v.call && html`<div class="calling"><span class="face">${v.call.name[0]}</span><h2>${v.call.name}</h2>
      <p>${v.call.state === 'connected' ? 'On the call (pretend: there is no sound)' : v.call.mine ? 'Calling…' : 'is calling you'}</p>
      <div class="row">${v.call.state === 'ringing' && !v.call.mine && html`<button onClick=${() => ask(post('call', { ...as, do: 'accept' }))}>Answer</button>`}
      <button class="end" onClick=${() => ask(post('call', { ...as, do: 'end' }))}>${v.call.state === 'ringing' && !v.call.mine ? 'Decline' : 'End call'}</button></div></div>`}
  </div>`;
}

const STORY = [
  ['login', 'Madhav logs in'], ['invite', 'Adds Papa and Mummy', 'In the Family tab. Or press Skip setup.'], ['accept', 'They accept', 'Pick each person above the right phone.'],
  ['checkin', 'Bulbul offers to ask about Papa’s day'], ['reply', 'Papa answers', 'Try: doctor ne operation ka bola hai, hospital dekhna padega.'], ['summary', 'The main points are saved as notes'],
  ['todo', 'Bulbul brings up what still has to be done'], ['read', 'Madhav adds a link or a screenshot of hospitals', 'With the paperclip on his phone.'],
  ['shared', 'He approves, and Papa gets the top 3'], ['chosen', 'Papa picks one'], ['nextDay', 'Next day', 'Press the button at the top.'],
];

function App() {
  const [state, setState] = useState(null);
  const [other, setOther] = useState('suresh');
  const [seen, setSeen] = useState({});
  const [toast, setToast] = useState('');
  const seq = useRef(0);
  const world = useRef(0);
  const shown = useRef(other);
  shown.current = other;
  const latest = useRef(0);
  const load = async () => {
    const n = ++latest.current;
    const next = await (await fetch(`/api/state?for=madhav,${shown.current}`)).json();
    if (n !== latest.current) return;
    // Follow the story: show the phone that something was just sent to.
    if (next.focus.seq < seq.current) { seq.current = 0; world.current++; setSeen({}); }
    if (next.focus.seq > seq.current) {
      seq.current = next.focus.seq;
      if (next.focus.person !== shown.current) return setOther(next.focus.person);
    }
    setState(next);
  };
  useEffect(() => { load(); }, [other]);
  useEffect(() => {
    const changes = new EventSource('/api/changes');
    changes.onmessage = load;
    return () => changes.close();
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 5000); return () => clearTimeout(t); }, [toast]);
  const ask = (promise) => promise.then(() => true, (e) => { setToast(e.message); return false; });
  if (!state) return html`<p style="padding:24px">Loading…</p>`;
  const right = state.views[other];
  const people = state.people.filter((p) => p.id !== 'madhav');
  const now = STORY.find(([id]) => !state.story.includes(id))?.[0];
  const count = Object.fromEntries(people.map((p) => [p.id, p.count]));
  if (seen[other] !== count[other]) setSeen({ ...seen, [other]: count[other] });
  return html`
    <header class="top"><div class="title"><h1>${state.title}</h1></div><b>${day(state.today, { weekday: 'long', day: 'numeric', month: 'long' })}</b>
      ${!state.story.includes('home') && html`<button onClick=${() => ask(post('fillIn'))}>Skip setup</button>`}
      <button class="main" onClick=${() => { stop(); ask(post('nextDay')); }}>Next day</button><button onClick=${() => { stop(); world.current++; setSeen({}); ask(post('reset')); }}>Start over</button></header>
    <main class="stage">
      <section><div class="caption"><h2>Madhav’s phone</h2></div><${Phone} key=${`m${world.current}`} v=${state.views.madhav} state=${state} ask=${ask}/></section>
      <aside class="guide"><div><h2>The story</h2><ol>${STORY.map(([id, text, hint]) => html`<li class=${state.story.includes(id) ? 'done' : id === now ? 'now' : ''}><span>${text}${id === now && hint && html`<small>${hint}</small>`}</span></li>`)}</ol></div>
        <div class="services"><h3>Powered by Sarvam</h3>
          <label><input type="checkbox" checked=${state.use.mind} disabled=${!state.available} onChange=${(e) => ask(post('use', { mind: e.target.checked }))}/><span>Understanding<br/><small>Sarvam 105B, Vision, Prism and embeddings. ${state.calls.mind} requests${state.calls.failed ? `, ${state.calls.failed} failed` : ''}</small></span></label>
          <label><input type="checkbox" checked=${state.use.voice} disabled=${!state.available} onChange=${(e) => ask(post('use', { voice: e.target.checked }))}/><span>Voice<br/><small>Saaras listens, Bulbul speaks. ${state.calls.voice} requests</small></span></label>
          <small>Switched off, simple rules and the browser’s own voice take over. Chrome then sends recordings to Google.</small></div></aside>
      <section><div class="caption"><div class="people">${people.map((p) => html`<button aria-pressed=${p.id === other} onClick=${() => setOther(p.id)}>${p.name}${p.relation ? `, ${p.relation}` : ''}${p.id !== other && p.count > (seen[p.id] ?? 0) && html`<span class="dot" title="New"></span>`}</button>`)}</div></div>
        ${right && html`<${Phone} key=${`${other}${world.current}`} two v=${right} state=${state} ask=${ask}/>`}</section>
    </main>${toast && html`<div class="toast" role="alert">${toast}</div>`}`;
}
render(html`<${App}/>`, document.getElementById('app'));
