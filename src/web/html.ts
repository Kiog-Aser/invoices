export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Tagged template that escapes interpolations unless they are wrapped with raw(). */
export class Raw {
  constructor(readonly value: string) {}
  toString() {
    return this.value;
  }
}
export const raw = (value: string) => new Raw(value);

export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = "";
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) {
      const v = values[i];
      if (v instanceof Raw) out += v.value;
      else if (Array.isArray(v)) out += v.map((x) => (x instanceof Raw ? x.value : esc(x))).join("");
      else if (v === false || v === null || v === undefined) out += "";
      else out += esc(v);
    }
  });
  return new Raw(out);
}

export const LOCKIN_URL = "https://lockinmcp.com/?utm_source=duly&utm_medium=open-source";
export const REPO_URL = "https://github.com/Kiog-Aser/invoices";

export const CSS = `
@font-face{font-family:Inter;font-weight:400;font-display:swap;src:url(/assets/fonts/Inter_400Regular.ttf) format("truetype")}
@font-face{font-family:Inter;font-weight:500;font-display:swap;src:url(/assets/fonts/Inter_500Medium.ttf) format("truetype")}
@font-face{font-family:Inter;font-weight:600;font-display:swap;src:url(/assets/fonts/Inter_600SemiBold.ttf) format("truetype")}
@font-face{font-family:Newsreader;font-weight:500;font-display:swap;src:url(/assets/fonts/Newsreader_500Medium.ttf) format("truetype")}
@font-face{font-family:"JetBrains Mono";font-weight:400;font-display:swap;src:url(/assets/fonts/JetBrainsMono_400Regular.ttf) format("truetype")}
:root{--ink:#111;--muted:#6b6b6b;--faint:#9a9a9a;--rule:#e7e7e4;--paper:#fafaf8;--card:#fff;--accent:#111;--good:#1d6b4f;--late:#b4361c;
--sans:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:400 14px/1.5 var(--sans);font-feature-settings:"tnum" 1,"cv11" 1;-webkit-font-smoothing:antialiased}
a{color:inherit}
.wrap{max-width:1040px;margin:0 auto;padding:0 32px}
.top{display:flex;align-items:center;justify-content:space-between;height:64px}
.mark{display:flex;align-items:center;gap:10px;font-weight:600;letter-spacing:-.01em;text-decoration:none}
.mark i{width:18px;height:18px;border-radius:5px;background:var(--ink);display:inline-block;position:relative}
.mark i:after{content:"";position:absolute;left:4px;right:4px;bottom:4px;height:2px;background:var(--paper);border-radius:1px}
.who{color:var(--muted)}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:0;margin:40px 0 48px;border-top:1px solid var(--ink)}
.stat{padding:18px 24px 0 0}
.stat+.stat{padding-left:24px;border-left:1px solid var(--rule)}
.k{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.v{font-size:34px;font-weight:600;letter-spacing:-.03em;line-height:1.15;margin-top:8px}
.v small{font-size:14px;font-weight:500;letter-spacing:0;color:var(--muted);margin-left:6px}
.v.late{color:var(--late)}
.v .sub{letter-spacing:0;font-weight:400;font-size:13px}
.sub{color:var(--muted);margin-top:4px;font-size:13px}
.tabs{display:flex;gap:22px;border-bottom:1px solid var(--rule);margin-bottom:4px}
.tabs a{padding:10px 0;text-decoration:none;color:var(--muted);border-bottom:1.5px solid transparent;margin-bottom:-1px}
.tabs a[aria-current]{color:var(--ink);border-color:var(--ink)}
.tabs span{color:var(--faint);margin-left:4px}
table{width:100%;border-collapse:collapse}
th{font-weight:400;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);text-align:left;padding:14px 12px 10px 0}
td{padding:15px 12px 15px 0;border-top:1px solid var(--rule);vertical-align:baseline}
tr.row{cursor:pointer}
tr.row:hover td{background:linear-gradient(var(--card),var(--card))}
.num{text-align:right;white-space:nowrap}
.id{font-family:var(--mono);font-size:12.5px;color:var(--muted)}
td a{text-decoration:none}
th:last-child,td:last-child{padding-right:0}
.each{display:none;color:var(--muted);font-size:13px}
.pill{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted);white-space:nowrap}
.pill:before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.pill.paid{color:var(--good)}.pill.late{color:var(--late)}.pill.draft{color:var(--faint)}.pill.sent{color:var(--ink)}
.empty{padding:72px 0 40px;max-width:520px}
.empty h2{font-size:22px;letter-spacing:-.02em;margin:0 0 8px;font-weight:600}
.empty p{color:var(--muted);margin:0 0 20px}
.say{font-size:15px;border-left:2px solid var(--ink);padding:2px 0 2px 14px;margin:0 0 10px}
pre{font-family:var(--mono);font-size:12.5px;background:var(--card);border:1px solid var(--rule);border-radius:8px;padding:14px 16px;overflow:auto;line-height:1.6}
.foot{display:flex;justify-content:space-between;gap:24px;padding:56px 0 40px;color:var(--muted);font-size:13px}
.foot a{text-decoration:none;color:var(--ink)}
.foot a:hover{text-decoration:underline}
.back{display:inline-flex;margin:28px 0 20px;color:var(--muted);text-decoration:none}
.detail{display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:40px;align-items:start;padding-bottom:24px}
.side .k{margin-top:22px}
.side .k:first-child{margin-top:0}
.side div{word-break:break-word}
.btn{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 18px;border-radius:8px;background:var(--accent);color:#fff;text-decoration:none;font-weight:500;border:0;font:inherit;cursor:pointer}
.btn.ghost{background:transparent;color:var(--ink);box-shadow:inset 0 0 0 1px var(--rule)}
.btns{display:flex;gap:10px;flex-wrap:wrap}
/* invoice paper */
.paper{background:var(--card);border:1px solid var(--rule);border-radius:10px;padding:56px;box-shadow:0 1px 2px rgba(0,0,0,.03),0 12px 40px -24px rgba(0,0,0,.12)}
.paper .head{display:flex;justify-content:space-between;align-items:flex-start}
.paper .biz{font-weight:600;font-size:16px}
.paper .biz img{max-height:40px;max-width:160px}
.paper .no{text-align:right;color:var(--muted)}
.paper .no b{display:block;color:var(--ink);font-weight:500}
.paper .due{margin:64px 0 48px}
.paper .amt{font-size:44px;font-weight:600;letter-spacing:-.035em;line-height:1.1;margin:8px 0 6px}
.paper.serif .amt{font-family:Newsreader,Georgia,serif;font-weight:500;letter-spacing:-.02em;font-size:50px}
.paper.mono,.paper.mono .amt{font-family:var(--mono);letter-spacing:0}
.paper .meta{display:grid;grid-template-columns:1fr 1fr auto;gap:24px;margin-bottom:48px;white-space:pre-line}
.paper .meta>div{min-width:0;overflow-wrap:break-word}
.paper .meta .r{text-align:right}
.paper .meta .k{margin-bottom:6px}
.paper table th:first-child{width:55%}
.paper tbody td{border-top:1px solid var(--rule)}
.paper thead th{border-bottom:1px solid var(--ink)}
.paper tbody tr:first-child td{border-top:0}
.totals{margin-left:auto;width:45%;margin-top:8px}
.totals div{display:flex;justify-content:space-between;padding:4px 0;color:var(--muted)}
.totals div span:last-child{color:var(--ink)}
.totals .t{border-top:1px solid var(--ink);margin-top:6px;padding-top:12px;font-weight:600;font-size:16px;color:var(--ink)}
.paper .pay{margin-top:40px;display:flex;align-items:center;gap:16px}
.paper .blocks{margin-top:32px;display:grid;gap:22px;white-space:pre-line}
.paper .blocks .k{margin-bottom:4px}
.status-paid{color:var(--good)}
.client-page{max-width:760px;margin:0 auto;padding:40px 20px 24px}
.client-actions{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px}
.badge{display:block;text-align:center;color:var(--faint);font-size:12px;padding:28px 0 40px;text-decoration:none}
.badge:hover{color:var(--muted)}
@media (max-width:760px){
 .wrap{padding:0 18px}
 .stats{grid-template-columns:1fr;border-top:0}
 .stat,.stat+.stat{padding:16px 0;border-left:0;border-top:1px solid var(--rule)}
 .stat:first-child{border-top:1px solid var(--ink)}
 .hide-sm{display:none}
 .detail{grid-template-columns:1fr}
 .paper{padding:28px 22px}
 .paper .due{margin:40px 0 32px}
 .paper .amt{font-size:34px}
 .paper .meta{grid-template-columns:1fr;gap:20px}
 .paper .meta .r{text-align:left}
 .totals{width:100%}
 .paper .qp{display:none}
 .each{display:block;margin-top:2px}
 .foot{flex-direction:column;gap:8px}
}
@media print{
 body{background:#fff}
 .client-actions,.badge{display:none}
 .paper{border:0;box-shadow:none;padding:0}
}
`;

export function page(title: string, body: Raw, opts: { accent?: string; robots?: string } = {}): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="${esc(opts.robots ?? "noindex,nofollow")}">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#111"/><rect x="8" y="21" width="16" height="3" rx="1.5" fill="#fafaf8"/></svg>')}">
<style>${CSS}${opts.accent ? `:root{--accent:${esc(opts.accent)}}` : ""}</style></head><body>${body.value}</body></html>`;
}
