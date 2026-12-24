const { Client } = require("@notionhq/client");
const { NotionToMarkdown } = require("notion-to-md");
const { marked } = require("marked");
const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");

const notion = new Client({ auth: process.env.NOTION_TOKEN });
const n2m = new NotionToMarkdown({ notionClient: notion });

// Notion's default "embed" transformer just drops a plain link (it shows up
// on the site as the literal word "embed"). Most embeds on this site are
// actually images/GIFs (memes, screenshots hosted elsewhere), so detect that
// case and emit real image markdown instead — it then flows through the
// existing localizeImages() pipeline like any other inline image and gets
// downloaded at build time, so it keeps working (and GIFs autoplay, which is
// the default browser behaviour for <img> once it's a real image tag) after
// publish.
n2m.setCustomTransformer("embed", async (block) => {
  const url = block.embed?.url;
  if (!url) return "";
  let probe = url;
  try {
    // Image proxies (e.g. DuckDuckGo's /iu/?u=<encoded original>) hide the
    // real file behind a query param; look at the original URL if present.
    const inner = new URL(url).searchParams.get("u");
    if (inner) probe = decodeURIComponent(inner);
  } catch {
    // Not a parseable URL with query params — fall back to the raw embed URL.
  }
  if (/\.(gif|png|jpe?g|webp|svg)(\?|#|$)/i.test(probe)) {
    return `![](${url})`;
  }
  return `[${url}](${url})`;
});

marked.setOptions({ gfm: true, breaks: false });

const DATABASE_ID  = process.env.NOTION_DATABASE_ID;
const ABOUT_PAGE_ID = "32183ed0-ddc8-81a2-9d30-cc6d8a87863c";
const BLOG_DB_ID   = "2e269c1c-9c88-4dc7-8cc7-2e20e17fec25";
const OUT_DIR = "./dist";

// ── CSS ──────────────────────────────────────────────────────────────────────
const CSS = `
* { margin: 0; padding: 0; box-sizing: border-box; }
:root {
  --bg:      #141518;
  --surface: #1b1d21;
  --border:  #2a2c33;
  --border2: #3a3d46;
  --text:    #c0c8d6;
  --muted:   #8f9bb0;
  --dim:     #8290a4;
  --white:   #e8eaf0;
  --accent:  #5fcfdc;
  --accent-rgb: 95,207,220;
  --code-bg: #1b1d21;
}
html { zoom: 1.10; overscroll-behavior-y:none; }
body { background:var(--bg); color:var(--text); font-family:'IBM Plex Sans',sans-serif; font-weight:400; font-size:14px; line-height:1.75; position:relative; }
/* Particle background, drawn by PARTICLES_JS. Dimmed on writeups and posts. */
#particles { position:fixed; inset:0; width:100%; height:100%; z-index:-1; pointer-events:none; }
#particles.dim { opacity:.45; }
/* 100vh is divided by the zoom above; otherwise it is 110% of the window. */
.shell { display:grid; grid-template-columns:260px 1fr; min-height:calc(100vh / 1.1); position:relative; z-index:1; }
::selection { background:rgba(var(--accent-rgb),.28); color:var(--white); }

/* Blinking terminal cursor (logo + hero). */
.cursor { color:var(--accent); font-weight:400; margin-left:1px; animation:blink 1.1s steps(1) infinite; }
@keyframes blink { 50% { opacity:0; } }
@media (prefers-reduced-motion: reduce) { .cursor { animation:none; } .index-row *, .blog-row *, .index-row::before, .blog-row::before { transition:none !important; } }

/* ── NAV ── */
nav { border-right:1px solid var(--border); padding:40px 0; position:fixed; top:0; left:0; width:260px; height:calc(100vh / 1.1); overflow-y:auto; }
.nav-logo { padding:0 28px 32px; }
.nav-logo a { font-family:'IBM Plex Mono',monospace; font-size:15px; font-weight:500; color:var(--white); text-decoration:none; letter-spacing:.5px; }
.nav-logo .tld { color:var(--muted); font-weight:300; }
.nav-platform, .nav-about { display:block; padding:5px 28px; color:var(--muted); font-family:'IBM Plex Mono',monospace; font-size:13px; text-decoration:none; opacity:1; }
.nav-platform::before, .nav-about::before { content:">"; display:inline-block; width:2ch; color:var(--accent); opacity:0; }
.nav-platform:hover, .nav-about:hover { color:var(--white); text-shadow:none; }
.nav-platform:hover::before, .nav-about:hover::before,
.nav-platform.active::before, .nav-about.active::before { opacity:1; }
.nav-platform.active, .nav-about.active { color:var(--white); }

/* ── MAIN ── */
main { grid-column:2; min-width:0; padding:52px 68px; max-width:900px; }
.page-platform { font-family:'IBM Plex Mono',monospace; font-size:13.5px; color:var(--muted); margin-bottom:8px; overflow-wrap:anywhere; }
.page-platform::before { content:"$ "; color:var(--accent); }

/* ── PAGE HEADER WITH ICON ── */
.page-header { display:flex; align-items:center; gap:22px; margin-bottom:18px; }
.box-icon { width:54px; height:54px; border-radius:50%; object-fit:cover; border:1px solid var(--border2); flex-shrink:0; background:var(--surface); }
.icon-placeholder { width:54px; height:54px; border-radius:50%; background:var(--surface); border:1px solid var(--border); flex-shrink:0; }
h1 { font-family:'IBM Plex Mono',monospace; font-size:28px; font-weight:500; color:var(--white); letter-spacing:.5px; }

.meta { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:44px; padding-bottom:36px; border-bottom:1px solid var(--border); }
.chip { font-family:'IBM Plex Mono',monospace; font-size:10.5px; color:var(--muted); background:var(--surface); border:1px solid var(--border); padding:3px 10px; border-radius:2px; }
.chip.easy   { color:#98c379; border-color:#2a4028; }
.chip.medium { color:#e5c07b; border-color:#483d1a; }
.chip.hard   { color:#e06c75; border-color:#481e22; }
.chip.insane { color:#c678dd; border-color:#3a1f48; }

/* ── CONTENT TYPOGRAPHY ── */
h2 { font-family:'IBM Plex Mono',monospace; font-size:17px; font-weight:500; color:var(--white); margin:44px 0 14px; }
h2::before { content:"# "; color:var(--accent); }
h3 { font-family:'IBM Plex Mono',monospace; font-size:14px; font-weight:500; color:var(--white); margin:30px 0 10px; }
p { color:var(--text); font-size:14px; margin-bottom:14px; }

/* ── CODE ── */
pre { position:relative; border-radius:5px; padding:40px 22px 18px; font-family:'IBM Plex Mono',monospace; font-size:12.5px; line-height:1.8; overflow-x:auto; margin:14px 0; border:1px solid var(--border2);
  background-color:var(--code-bg);
  background-image:
    radial-gradient(circle at 21px 18px, #e06c75 0 4px, transparent 5px),
    radial-gradient(circle at 39px 18px, #e5c07b 0 4px, transparent 5px),
    radial-gradient(circle at 57px 18px, #98c379 0 4px, transparent 5px),
    linear-gradient(var(--border2), var(--border2));
  background-repeat:no-repeat;
  background-size:auto,auto,auto,100% 1px;
  background-position:0 0,0 0,0 0,0 35px;
  background-attachment:scroll; }
code { font-family:'IBM Plex Mono',monospace; font-size:12px; color:#abb2bf; background:var(--surface); border:1px solid var(--border2); padding:1px 6px; border-radius:3px; }
pre code { background:none !important; border:none !important; padding:0 !important; font-size:12.5px; }
.hljs { background:var(--code-bg) !important; }
/* Terminal transcripts use "#" as the root shell prompt, not a bash comment,
   so hljs's bash grammar wrongly swallows "# <command>" lines as a comment
   and dims/italicises them. Render them like normal command text instead. */
.hljs-comment, .hljs-quote { color:var(--text) !important; font-style:normal !important; }

blockquote { border-left:2px solid var(--border2); padding:2px 0 2px 14px; color:var(--muted); font-size:13px; margin:16px 0; }
hr { border:none; border-top:1px solid var(--border); margin:38px 0; }
ul, ol { padding-left:22px; color:var(--text); font-size:14px; margin-bottom:14px; }
li { padding:3px 0; }
li code { font-size:11.5px; }
a { color:var(--accent); text-decoration:none; opacity:.85; transition:opacity .15s, text-shadow .15s; }
a:hover { opacity:1; }
img { max-width:100%; height:auto; display:block; border-radius:4px; margin:16px 0; }
p { overflow-wrap:break-word; word-break:break-word; }

/* ── TABLES ── */
table { border-collapse:collapse; width:100%; margin:16px 0; font-size:12.5px; }
thead tr { border-bottom:1px solid var(--border2); }
th { font-family:'IBM Plex Mono',monospace; font-size:10px; color:var(--dim); text-transform:uppercase; letter-spacing:1.5px; padding:8px 12px; text-align:left; font-weight:400; }
td { padding:9px 12px; color:var(--text); border-bottom:1px solid var(--border); vertical-align:top; }
td code { font-size:11px; }
tr:last-child td { border-bottom:none; }
strong { color:var(--white); font-weight:500; }
em { color:var(--muted); font-style:italic; }

/* ── INDEX ROWS ── */
.index-row { display:flex; align-items:center; gap:13px; padding:8px 10px 8px 0; color:var(--text); text-decoration:none; opacity:1; font-family:'IBM Plex Mono',monospace; }
.index-row::before, .blog-row::before { content:">"; font-family:'IBM Plex Mono',monospace; flex:0 0 11px; color:var(--accent); opacity:0; transform:translateX(-8px); transition:opacity .2s, transform .2s; }
.index-row, .blog-row { transition:opacity .2s; }
.index-name, .blog-title { transition:color .2s, transform .2s; }
.index-icon img, .blog-row img { transition:box-shadow .2s; }
/* Hover: no box. The marker slides in and the other rows step back. */
main:has(.index-row:hover) .index-row:not(:hover), main:has(.blog-row:hover) .blog-row:not(:hover) { opacity:.4; }
.index-row:is(:hover,:focus-visible)::before, .blog-row:is(:hover,:focus-visible)::before { opacity:1; transform:none; }
.index-row:hover img, .blog-row:hover img { box-shadow:0 0 14px rgba(var(--accent-rgb),.35); }
.index-row:is(:hover,:focus-visible) .index-name { color:var(--accent); transform:translateX(5px); }
.index-icon { flex-shrink:0; }
.index-icon img { width:30px; height:30px; border-radius:50%; object-fit:cover; display:block; margin:0; }
.index-icon-placeholder { width:30px; height:30px; border-radius:50%; background:var(--surface); border:1px solid var(--border2); }
.index-name { flex:1; min-width:0; font-size:14px; color:var(--white); }
.index-os, .index-diff, .index-lock { font-size:12.5px; color:var(--muted); flex:0 0 76px; }
.index-diff { flex-basis:64px; }
.index-lock { flex-basis:88px; }
.index-diff.easy { color:#98c379; } .index-diff.medium { color:#e5c07b; } .index-diff.hard { color:#ef7f88; } .index-diff.insane { color:#cf8ae6; }

/* ── LOCK ── */
.lock-card { margin-top:32px; border:1px solid var(--border2); border-radius:5px; padding:28px 32px; max-width:540px; background:var(--surface); }
.lock-card h3 { font-family:'IBM Plex Mono',monospace; font-size:12.5px; font-weight:500; color:var(--white); margin:0 0 10px; letter-spacing:.3px; text-transform:none; }
.lock-card p { font-size:13px; color:var(--muted); margin-bottom:0; }
.lock-card .eta { font-family:'IBM Plex Mono',monospace; font-size:11px; color:var(--dim); margin-top:18px; padding-top:18px; border-top:1px solid var(--border); }

/* ── ABOUT PAGE ── */
.about-role { font-family:'IBM Plex Mono',monospace; font-size:13.5px; color:var(--accent); margin:2px 0 40px; }
.about-bio { max-width:600px; margin:14px 0 52px; }
.about-bio p { font-size:14px; line-height:1.9; color:var(--text); margin-bottom:14px; }

/* ── TABS ── */
.tab-bar { display:flex; gap:0; margin-bottom:0; border-bottom:1px solid var(--border); margin:20px 0 12px; }
.tab { background:none; border:none; padding:10px 0; margin-right:28px; font-family:'IBM Plex Mono',monospace; font-size:13px; color:var(--muted); cursor:pointer; border-bottom:2px solid transparent; margin-bottom:-1px; transition:color .15s; }
.tab:hover { color:var(--white); }
.tab.active { color:var(--white); border-bottom-color:var(--accent); }

/* ── BLOG INDEX ── */
.blog-row { display:flex; gap:13px; padding:16px 10px 16px 0; text-decoration:none; opacity:1; }
.blog-row:is(:hover,:focus-visible) .blog-title { color:var(--accent); transform:translateX(5px); }
.blog-title { font-family:'IBM Plex Mono',monospace; font-size:15px; color:var(--white); margin-bottom:4px; }
.blog-date { font-family:'IBM Plex Mono',monospace; font-size:10.5px; color:var(--dim); margin-bottom:10px; }
.blog-excerpt { font-size:14px; color:var(--muted); line-height:1.65; }
.blog-tags { display:flex; gap:6px; margin-top:10px; flex-wrap:wrap; }
/* ── BLOG POST ── */
.post-meta { display:flex; gap:12px; align-items:center; flex-wrap:wrap; margin-bottom:44px; padding-bottom:36px; border-bottom:1px solid var(--border); }
.post-date { font-family:'IBM Plex Mono',monospace; font-size:10.5px; color:var(--dim); }

/* ── FOOTER ── */
footer { border-top:1px solid var(--border); margin-top:64px; padding:28px 0 8px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:14px; }
.footer-copy { font-family:'IBM Plex Mono',monospace; font-size:12px; color:var(--dim); }
.footer-links { display:flex; gap:20px; align-items:center; }
.footer-link { font-family:'IBM Plex Mono',monospace; font-size:12px; color:var(--muted); opacity:1; }
.footer-link:hover { color:var(--white); }

/* ── SCROLLBAR ── */
::-webkit-scrollbar { width:3px; }
::-webkit-scrollbar-thumb { background:var(--border2); border-radius:2px; }

/* ── MOBILE ── */
.mobile-topbar { display:none; }
.hamburger { background:none; border:none; cursor:pointer; padding:6px; display:flex; flex-direction:column; justify-content:center; gap:5px; }
.hamburger span { display:block; width:20px; height:2px; background:var(--muted); border-radius:1px; }
.nav-overlay { display:none; position:fixed; inset:0; z-index:99; background:rgba(0,0,0,.55); }

@media (max-width:768px) {
  .shell { grid-template-columns:1fr; z-index:auto; } /* auto: lets the menu sit above .nav-overlay */
  main { grid-column:1; }
  .mobile-topbar { display:flex; align-items:center; justify-content:space-between; padding:14px 20px; background:var(--bg); border-bottom:1px solid var(--border); position:sticky; top:0; z-index:100; }
  .mobile-logo { font-family:'IBM Plex Mono',monospace; font-size:15px; font-weight:500; color:var(--white); text-decoration:none; letter-spacing:.5px; }
  .mobile-logo .tld { color:var(--muted); font-weight:300; }
  nav { position:fixed; top:0; left:-270px; width:260px; height:100%; z-index:101; transition:left .25s ease; border-right:1px solid var(--border); background:var(--bg); overflow-y:auto; }
  nav.nav-open { left:0; }
  .nav-overlay.nav-open { display:block; }
  main { padding:28px 20px 52px; }
  h1 { font-size:22px; }
  pre { padding:36px 16px 14px; font-size:11.5px; overflow-x:auto; }
  .lock-card { padding:22px 20px; }
  table { font-size:11.5px; }
  th, td { padding:7px 8px; }
  .about-bio { max-width:100%; }
  .index-name { font-size:13px; }
  .index-os { display:none; }
  .page-header { gap:14px; }
  main { overflow-x:hidden; }
  pre { white-space:pre; overflow-x:auto; max-width:100%; }
  code { word-break:break-all; }
  pre code { word-break:normal; }
  img { max-width:100%; }
}
`;

const HLJS_HEAD = `
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/atom-one-dark.min.css">
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/languages/bash.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/languages/powershell.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/languages/xml.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/languages/javascript.min.js"></script>`;

// Drifting dots joined by thin lines; nearby ones link to and follow the mouse.
// Static when the visitor prefers reduced motion or has no mouse.
const PARTICLES_JS = `<script>
(function(){
  var cv=document.createElement('canvas'),g=cv.getContext('2d');
  cv.id='particles';cv.setAttribute('aria-hidden','true');
  if(document.querySelector('.page-header'))cv.className='dim';
  document.body.prepend(cv);
  var still=matchMedia('(prefers-reduced-motion: reduce), (hover: none)');
  var mouse={x:-9999,y:-9999},W=0,H=0,pts=[],raf=0;
  function line(a,b,max,alpha){
    var d=Math.hypot(a.x-b.x,a.y-b.y);
    if(d>max)return;
    g.strokeStyle='rgba(95,207,220,'+alpha*(1-d/max)+')';
    g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();
  }
  function draw(){
    g.clearRect(0,0,W,H);g.lineWidth=1;g.fillStyle='rgba(95,207,220,.4)';
    for(var i=0;i<pts.length;i++){
      for(var j=i+1;j<pts.length;j++)line(pts[i],pts[j],110,.16);
      line(pts[i],mouse,190,.55);
      g.fillRect(pts[i].x-1,pts[i].y-1,2,2);
    }
  }
  function fit(){
    var d=Math.min(window.devicePixelRatio||1,2);
    W=cv.offsetWidth;H=cv.offsetHeight;
    cv.width=W*d;cv.height=H*d;g.setTransform(d,0,0,d,0,0);
    var n=Math.min(110,Math.round(W*H/13000));
    pts.length=Math.min(pts.length,n);
    while(pts.length<n)pts.push({x:Math.random()*W,y:Math.random()*H,vx:(Math.random()-.5)*.35,vy:(Math.random()-.5)*.35});
    draw();
  }
  function step(){
    pts.forEach(function(p){
      var dx=mouse.x-p.x,dy=mouse.y-p.y,d=Math.hypot(dx,dy);
      if(d<190&&d>0){var f=(d-120)/70*.4;p.x+=dx/d*f;p.y+=dy/d*f;}
      p.x=(p.x+p.vx+W)%W;p.y=(p.y+p.vy+H)%H;
    });
    draw();raf=requestAnimationFrame(step);
  }
  function run(){cancelAnimationFrame(raf);if(still.matches)draw();else raf=requestAnimationFrame(step);}
  document.addEventListener('mousemove',function(e){
    var r=cv.getBoundingClientRect();
    mouse.x=(e.clientX-r.left)*W/r.width;mouse.y=(e.clientY-r.top)*H/r.height;
  });
  document.documentElement.addEventListener('mouseleave',function(){mouse.x=mouse.y=-9999;});
  window.addEventListener('resize',fit);
  still.addEventListener('change',run);
  fit();run();
})();
<\/script>`;

const MOBILE_JS = `${PARTICLES_JS}
<script>
(function(){
  var btn=document.getElementById('mob-hamburger');
  var nav=document.querySelector('nav');
  var overlay=document.getElementById('nav-overlay');
  if(!btn)return;
  function openNav(){nav.classList.add('nav-open');overlay.classList.add('nav-open');}
  function closeNav(){nav.classList.remove('nav-open');overlay.classList.remove('nav-open');}
  btn.addEventListener('click',function(){nav.classList.contains('nav-open')?closeNav():openNav();});
  overlay.addEventListener('click',closeNav);
})();
<\/script>`;

// ── Helpers ──────────────────────────────────────────────────────────────────
function buildMobileTopbar(depth) {
  const prefix = pathPrefix(depth);
  return `<div class="mobile-topbar">
  <a href="${prefix}" class="mobile-logo">0xnrg<span class="tld">.se</span><span class="cursor">█</span></a>
  <button id="mob-hamburger" class="hamburger" aria-label="Toggle navigation">
    <span></span><span></span><span></span>
  </button>
</div>
<div id="nav-overlay" class="nav-overlay"></div>`;
}

function platformLabel(platform) {
  const map = { HTB: "Hack The Box", VulnLab: "VulnLab", OFFSEC: "OffSec", Other: "Other" };
  return map[platform] || platform;
}

function diffClass(diff) {
  return (diff || "").toLowerCase();
}

function slugify(name) {
  return name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9\-]/g, "");
}

function extractContentPageId(page) {
  if (page.notionPageUrl) {
    const match = page.notionPageUrl.match(/([a-f0-9]{32})(?:[?#].*)?$/i);
    if (match) {
      const h = match[1];
      return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
    }
  }
  return page.id;
}

// Notion serialises toggles and toggleable headings by indenting their children
// with a tab. Markdown reads a leading tab as an indented code block, so those
// sections collapse into one grey box where the ``` fences and image markdown
// show up as literal text instead of real code blocks and images. Flatten each
// toggle into a plain section: drop the {toggle="true"} marker and strip one
// level of tab indentation from the lines that follow.
function flattenNotionToggles(md) {
  const out = [];
  let inFence = false;
  let fenceIndented = false; // was the open fence itself tab-indented (i.e. inside a toggle)?
  for (const raw of md.split("\n")) {
    const fence = raw.match(/^(\t*)(```|~~~)/);
    if (fence) {
      // A code fence: toggle-nested code marks only the fence lines with a tab,
      // not the code content, so track state here rather than by line indent.
      if (!inFence) { inFence = true; fenceIndented = fence[1].length > 0; }
      else inFence = false;
      out.push(raw.startsWith("\t") ? raw.slice(1) : raw);
    } else if (inFence) {
      // De-indent code content only for toggle-nested fences; leave top-level
      // code blocks untouched so deliberate tab indentation survives.
      out.push(fenceIndented && raw.startsWith("\t") ? raw.slice(1) : raw);
    } else {
      // Outside a fence: drop the {toggle="true"} marker and de-indent one level.
      const line = raw.replace(/^(#{1,6}\s+.*?)\s*\{toggle="?true"?\}\s*$/, "$1");
      out.push(line.startsWith("\t") ? line.slice(1) : line);
    }
  }
  return out.join("\n");
}

function markdownToHtml(md) {
  const stripped = flattenNotionToggles(md).replace(/^#\s+.+\n?/, "");
  return marked.parse(stripped);
}

// Returns a relative path prefix for the given depth level
// depth 0 = dist/          → "./"
// depth 1 = dist/htb/      → "../"
// depth 2 = dist/htb/slug/ → "../../"
function pathPrefix(depth) {
  return depth === 0 ? "./" : "../".repeat(depth);
}

// Copy favicon from repo root to dist, return filename or null
function copyFavicon() {
  for (const ext of ["ico", "png", "svg"]) {
    const src = path.join(".", `favicon.${ext}`);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(OUT_DIR, `favicon.${ext}`));
      console.log(`Copied favicon.${ext} to dist/`);
      return `favicon.${ext}`;
    }
  }
  return null;
}

function faviconTag(faviconFile, depth) {
  if (!faviconFile) return "";
  return `<link rel="icon" href="${pathPrefix(depth)}${faviconFile}">`;
}

// ── buildFooter ───────────────────────────────────────────────────────────────
function buildFooter() {
  const year = new Date().getFullYear();
  return `<footer>
  <span class="footer-copy">© ${year} 0xnrg</span>
  <div class="footer-links">
    <a href="mailto:0xnrg@proton.me" class="footer-link" title="Mail">mail</a>
    <a href="https://www.linkedin.com/in/chrcar/" class="footer-link" title="LinkedIn" target="_blank" rel="noopener">linkedin</a>
    <a href="https://discord.com/users/1153883720999260222" class="footer-link" title="Discord: 0xnrg" target="_blank" rel="noopener">discord</a>
    <a href="https://app.hackthebox.com/users/2049492" class="footer-link" title="Hack The Box" target="_blank" rel="noopener">htb</a>
  </div>
</footer>`;
}

// Picks the downloadable URL out of a Notion page icon.
// Notion has three image-backed icon types: "external" (linked URL), "file"
// (uploaded to the page) and "custom_emoji" (workspace emoji). Plain "emoji"
// icons are a unicode character with no URL, so they return null.
function iconUrl(icon) {
  if (!icon) return null;
  return icon.external?.url || icon.file?.url || icon.custom_emoji?.url || null;
}

// ── retry helpers ────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Retries a Notion API call on rate limits (429), server errors (5xx) and
// transient network failures, honouring Retry-After. A genuine 404
// (object_not_found — page deleted or not shared) is NOT retryable and fails
// fast so it still surfaces in the log rather than being masked.
async function withRetry(fn, label, tries = 5) {
  let delay = 1000;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const st = e?.status;
      const code = e?.code;
      const retryable =
        st === 429 || (typeof st === "number" && st >= 500) ||
        code === "rate_limited" || code === "service_unavailable" || code === "internal_server_error" ||
        ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED"].includes(code);
      if (attempt >= tries || !retryable) throw e;
      const retryAfter = Number(e?.headers?.["retry-after"]) * 1000;
      const wait = retryAfter > 0 ? retryAfter : delay;
      console.warn(`  ${label}: ${e.message} — retry ${attempt}/${tries - 1} in ${Math.round(wait / 1000)}s`);
      await sleep(wait);
      delay = Math.min(delay * 2, 30000);
    }
  }
}

// Maps a response Content-Type to a file extension. Proxied/embed URLs (e.g.
// DuckDuckGo's image proxy, at a path like "/iu/" with no extension of its
// own) need the real file type read off what the server actually served,
// not guessed from the URL.
const CONTENT_TYPE_EXT = {
  "image/gif":     ".gif",
  "image/png":     ".png",
  "image/jpeg":    ".jpg",
  "image/webp":    ".webp",
  "image/svg+xml": ".svg",
};

// Best-effort extension from a URL's own path, ignoring the query string.
// Used only as a fallback when the response has no recognised Content-Type.
function extFromUrl(url) {
  try {
    return path.extname(new URL(url).pathname) || null;
  } catch {
    return null;
  }
}

// ── downloadAsset ────────────────────────────────────────────────────────────
// Downloads a URL to dist/{subdir}/{name}.ext, following redirects.
// Returns the root-relative path "/{subdir}/..." or null on failure.
async function downloadAsset(url, subdir, name) {
  if (!url) return null;
  try {
    const dir = path.join(OUT_DIR, subdir);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const fetchTo = (target, redirects = 0) => new Promise((resolve, reject) => {
      const protocol = target.startsWith("https") ? https : http;
      const req = protocol.get(target, (res) => {
        // Notion's S3 URLs occasionally 30x to the real object.
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
          res.resume();
          return resolve(fetchTo(new URL(res.headers.location, target).href, redirects + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        // Prefer the real Content-Type over the URL's own extension: a
        // proxied URL would otherwise save a GIF's bytes as "name.png".
        const ctype = (res.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        const ext = CONTENT_TYPE_EXT[ctype] || extFromUrl(target) || ".png";
        const filename = `${name}${ext}`;
        const filepath = path.join(dir, filename);
        const file = fs.createWriteStream(filepath);
        res.pipe(file);
        file.on("finish", () => file.close(() => resolve(filename)));
        file.on("error", reject);
      });
      // Don't let a stalled S3 connection hang the whole build.
      req.setTimeout(30000, () => req.destroy(new Error("download timeout")));
      req.on("error", reject);
    });

    const filename = await fetchTo(url);
    return `/${subdir}/${filename}`;
  } catch (e) {
    console.warn(`  Could not download asset ${subdir}/${name}:`, e.message);
    return null;
  }
}

// ── downloadIcon ─────────────────────────────────────────────────────────────
// Downloads a Notion icon URL to dist/icons/{prefix}-{slug}.ext
// Returns the root-relative path "/icons/..." or null on failure.
function downloadIcon(url, prefix, slug) {
  return downloadAsset(url, "icons", `${prefix}-${slug}`);
}

// ── localizeImages ───────────────────────────────────────────────────────────
// Notion embeds inline images as time-limited signed S3 URLs (they expire ~5
// minutes after the build). Download each one into dist/images/ and rewrite the
// markdown to the local copy so the images keep working after publish.
async function localizeImages(md, prefix) {
  if (!md) return md;
  const seen = new Map();
  let index = 0;
  for (const m of md.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)) {
    const url = m[1];
    if (seen.has(url)) continue;
    index++;
    const local = await downloadAsset(url, "images", `${prefix}-${index}`);
    if (local) seen.set(url, local);
  }
  for (const [url, local] of seen) md = md.split(url).join(local);
  return md;
}

const PLATFORMS = [
  { key: "htb",        label: "Hack The Box", slug: "htb"       },
  { key: "offsec",     label: "OffSec",        slug: "offsec"    },
];

// ── buildNav ─────────────────────────────────────────────────────────────────
// depth: 0 = root, 1 = platform index, 2 = writeup page
// activePlatform: "htb" | "offsec" | "blog" | "about"
function buildNav(depth, activePlatform) {
  const prefix = pathPrefix(depth);

  let html = `<nav>\n<div class="nav-logo"><a href="${prefix}">0xnrg<span class="tld">.se</span><span class="cursor">█</span></a></div>\n`;

  for (const p of PLATFORMS) {
    const href = `${prefix}${p.slug}/`;
    const isActive = p.key === activePlatform;
    html += `<a href="${href}" class="nav-platform${isActive ? " active" : ""}">${p.slug}/</a>\n`;
  }

  html += `<a href="${prefix}blog/" class="nav-about${activePlatform === "blog" ? " active" : ""}">blog/</a>\n`;
  html += `<a href="${prefix}" class="nav-about${activePlatform === "about" ? " active" : ""}">about</a>\n`;
  html += `</nav>\n`;
  return html;
}

// ── buildBlogIndex ────────────────────────────────────────────────────────────
function buildBlogIndex(posts, nav, faviconFile) {
  const rows = posts.length === 0
    ? `<p style="margin-top:32px;font-family:'IBM Plex Mono',monospace;font-size:12px;color:var(--dim);">No posts published yet.</p>`
    : posts.map(p => {
        const dateStr = p.date ? new Date(p.date).toLocaleDateString("sv-SE") : "";
        const tags = (p.tags || []).map(t => `<span class="chip">${t}</span>`).join("");
        const excerpt = p.excerpt ? `<div class="blog-excerpt">${p.excerpt}</div>` : "";
        const iconHtml = p.icon
          ? `<img src="${p.icon}" alt="${p.name}" width="48" height="48" style="border-radius:50%;object-fit:cover;border:1px solid var(--border2);flex-shrink:0;">`
          : `<div style="width:48px;height:48px;border-radius:50%;background:var(--surface);border:1px solid var(--border);flex-shrink:0;"></div>`;
        return `<a href="${p.slug}/" class="blog-row">
  <div style="padding-top:2px;">${iconHtml}</div>
  <div style="flex:1;min-width:0;">
    <div class="blog-date">${dateStr}</div>
    <div class="blog-title">${p.name}</div>
    ${excerpt}
    <div class="blog-tags">${tags}</div>
  </div>
</a>`;
      }).join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Blog — 0xnrg.se</title>
${faviconTag(faviconFile, 1)}
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500&family=IBM+Plex+Sans:wght@300;400;500&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body>
${buildMobileTopbar(1)}
<div class="shell">
${nav}
<main>
  <div class="page-platform">ls blog</div>
  <h1>Posts</h1>
  <div style="border-bottom:1px solid var(--border);margin:20px 0 12px;"></div>
  ${rows}
  ${buildFooter()}
</main>
</div>
${MOBILE_JS}
</body>
</html>`;
}

// ── buildBlogPostPage ─────────────────────────────────────────────────────────
function buildBlogPostPage(post, nav, faviconFile) {
  const dateStr = post.date ? new Date(post.date).toLocaleDateString("sv-SE") : "";
  const tags = (post.tags || []).map(t => `<span class="chip">${t}</span>`).join("");
  const iconHtml = post.icon
    ? `<img src="${post.icon}" class="box-icon" alt="${post.name}">`
    : `<div class="icon-placeholder"></div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${post.name} — 0xnrg.se</title>
${faviconTag(faviconFile, 2)}
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500&family=IBM+Plex+Sans:wght@300;400;500&display=swap" rel="stylesheet">
${HLJS_HEAD}
<style>${CSS}</style>
</head>
<body>
${buildMobileTopbar(2)}
<div class="shell">
${nav}
<main>
  <div class="page-platform">cat blog/${post.slug}.md</div>
  <div class="page-header">
    ${iconHtml}
    <h1>${post.name}</h1>
  </div>
  <div class="post-meta">
    <span class="post-date">${dateStr}</span>
    ${tags}
  </div>
  ${post.bodyHtml}
  ${buildFooter()}
</main>
</div>
<script>hljs.highlightAll();</script>
${MOBILE_JS}
</body>
</html>`;
}

// ── buildAboutPage ────────────────────────────────────────────────────────────
function buildAboutPage(nav, bioHtml, faviconFile) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>0xnrg.se</title>
${faviconTag(faviconFile, 0)}
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500&family=IBM+Plex+Sans:wght@300;400;500&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body>
${buildMobileTopbar(0)}
<div class="shell">
${nav}
<main>
  <div class="page-platform">whoami</div>
  <h1>0xnrg</h1>
  <div class="about-role">Offensive Security Specialist</div>
  <div class="page-platform">cat about.md</div>

  <div class="about-bio">
    ${bioHtml}
  </div>

  ${buildFooter()}
</main>
</div>
${MOBILE_JS}
</body>
</html>`;
}

// Pro Labs are always restricted; everything else until it is Completed.
function isRestricted(page) {
  return page.category === "Pro Lab" || page.status !== "Completed";
}

// Copy for the "restricted" card shown on restricted writeups
function lockCopy(page) {
  if (page.category === "Pro Lab") {
    return {
      body: "Pro Lab writeups are not published on this site.",
      eta:  "Status — Restricted"
    };
  }
  if (page.platform === "HTB") {
    return {
      body: "This machine is currently active. The full writeup will be published once the box retires, in accordance with HTB's NDA policy.",
      eta:  "Status — Active"
    };
  }
  return {
    body: "This writeup is still in progress. The full version will be published once the lab is finished.",
    eta:  "Status — In Progress"
  };
}

// ── buildPage ─────────────────────────────────────────────────────────────────
function buildPage(page, nav, bodyHtml, faviconFile) {
  const isLocked = isRestricted(page);
  const focusTags = (page.focus || []).map(f => `<span class="chip">${f}</span>`).join("");
  const osTags = page.os ? `<span class="chip">${page.os}</span>` : "";
  const diffTag = page.difficulty ? `<span class="chip ${diffClass(page.difficulty)}">${page.difficulty}</span>` : "";

  const iconHtml = page.icon
    ? `<img src="${page.icon}" class="box-icon" alt="${page.name}">`
    : `<div class="icon-placeholder"></div>`;

  const lock = lockCopy(page);
  const contentHtml = isLocked
    ? `<div class="lock-card">
  <div style="font-size:16px;color:var(--dim);margin-bottom:14px;">—</div>
  <h3>Writeup restricted</h3>
  <p>${lock.body}</p>
  <div class="eta">${lock.eta}</div>
</div>`
    : bodyHtml;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${page.name} — 0xnrg.se</title>
${faviconTag(faviconFile, 2)}
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500&family=IBM+Plex+Sans:wght@300;400;500&display=swap" rel="stylesheet">
${HLJS_HEAD}
<style>${CSS}</style>
</head>
<body>
${buildMobileTopbar(2)}
<div class="shell">
${nav}
<main>
  <div class="page-platform">cat ${slugify(page.platform)}/${page.slug}.md</div>
  <div class="page-header">
    ${iconHtml}
    <h1>${page.name}</h1>
  </div>
  <div class="meta">
    ${diffTag}${osTags}${focusTags}
  </div>
  ${contentHtml}
  ${buildFooter()}
</main>
</div>
<script>hljs.highlightAll();</script>
${MOBILE_JS}
</body>
</html>`;
}

// ── buildFlatIndex ────────────────────────────────────────────────────────────
// Generates a platform index at dist/{slug}/index.html (depth=1) — flat list, no tabs
function buildFlatIndex(label, heading, items, nav, faviconFile) {
  const rows = buildIndexRows(items);
  const emptyMsg = items.length === 0
    ? `<p style="margin-top:32px;font-family:'IBM Plex Mono',monospace;font-size:12px;color:var(--dim);">No writeups published yet.</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${label} — 0xnrg.se</title>
${faviconTag(faviconFile, 1)}
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500&family=IBM+Plex+Sans:wght@300;400;500&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body>
${buildMobileTopbar(1)}
<div class="shell">
${nav}
<main>
  <div class="page-platform">ls ${slugify(label)}</div>
  <h1>${label}</h1>
  <div style="border-bottom:1px solid var(--border);margin:20px 0 12px;"></div>
  ${rows}${emptyMsg}
  ${buildFooter()}
</main>
</div>
${MOBILE_JS}
</body>
</html>`;
}

// ── buildIndex ────────────────────────────────────────────────────────────────
// Generates dist/htb/index.html (depth=1)
function buildIndexRows(pages) {
  return pages.map(p => {
    const isLocked = isRestricted(p);
    const lockHtml = isLocked ? `<span class="index-lock">restricted</span>` : "";
    const iconHtml = p.icon
      ? `<img src="${p.icon}" alt="" width="30" height="30">`
      : `<div class="index-icon-placeholder"></div>`;

    return `<a href="${p.slug}/" class="index-row">
  <span class="index-icon">${iconHtml}</span>
  <span class="index-name">${p.name.toLowerCase()}</span>
  <span class="index-os">${p.os.toLowerCase()}</span>
  <span class="index-diff ${diffClass(p.difficulty)}">${p.difficulty.toLowerCase()}</span>
  ${lockHtml}
</a>`;
  }).join("\n");
}

function buildIndex(labs, proLabs, nav, faviconFile) {
  const labRows    = buildIndexRows(labs);
  const proLabRows = buildIndexRows(proLabs);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Hack The Box — 0xnrg.se</title>
${faviconTag(faviconFile, 1)}
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500&family=IBM+Plex+Sans:wght@300;400;500&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body>
${buildMobileTopbar(1)}
<div class="shell">
${nav}
<main>
  <div class="page-platform">ls htb/<span id="ls-path">labs</span></div>
  <h1>Hack The Box</h1>
  <div class="tab-bar">
    <button class="tab active" onclick="showTab('labs', this)">labs</button>
    <button class="tab" onclick="showTab('prolabs', this)">pro labs</button>
  </div>
  <div id="tab-labs">${labRows}</div>
  <div id="tab-prolabs" style="display:none">${proLabRows}</div>
  ${buildFooter()}
</main>
</div>
<script>
function showTab(t, btn) {
  document.getElementById('tab-labs').style.display    = t === 'labs'    ? 'block' : 'none';
  document.getElementById('tab-prolabs').style.display = t === 'prolabs' ? 'block' : 'none';
  document.getElementById('ls-path').textContent = t;
  document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}
</script>
${MOBILE_JS}
</body>
</html>`;
}

// ── fetchAbout ────────────────────────────────────────────────────────────────
async function fetchAbout() {
  console.log("Fetching About Me page from Notion...");
  try {
    const mdBlocks = await withRetry(() => n2m.pageToMarkdown(ABOUT_PAGE_ID), "About page");
    const mdString = n2m.toMarkdownString(mdBlocks);
    const md = await localizeImages(mdString.parent || "", "about");
    const html = markdownToHtml(md);
    return html.trim() || "<p>No bio content found.</p>";
  } catch (e) {
    console.warn("Could not fetch About Me page:", e.message);
    return "<p>Bio unavailable.</p>";
  }
}

// ── fetchBlogPosts ────────────────────────────────────────────────────────────
async function fetchBlogPosts() {
  console.log("Fetching blog posts from Notion...");
  try {
    const res = await withRetry(() => notion.databases.query({
      database_id: BLOG_DB_ID,
      filter: { property: "Status", select: { equals: "Published" } },
      sorts: [{ property: "Date", direction: "descending" }]
    }), "blog database");

    const posts = res.results.map(result => {
      const props = result.properties;
      const name = props.Name?.title?.[0]?.plain_text || "Untitled";
      return {
        id:      result.id,
        name,
        date:    props.Date?.date?.start || null,
        tags:    props.Tags?.multi_select?.map(t => t.name) || [],
        excerpt: props.Excerpt?.rich_text?.[0]?.plain_text || "",
        slug:    slugify(name),
        icon:    null,
        bodyHtml: ""
      };
    });

    console.log(`Found ${posts.length} published blog posts — fetching content & icons...`);

    for (const post of posts) {
      try {
        console.log(`  ${post.name}`);
        const [pageMeta, mdBlocks] = await Promise.all([
          withRetry(() => notion.pages.retrieve({ page_id: post.id }), `retrieve ${post.name}`),
          withRetry(() => n2m.pageToMarkdown(post.id), `content ${post.name}`)
        ]);
        post.icon = await downloadIcon(iconUrl(pageMeta.icon), "blog", post.slug);
        const mdString = n2m.toMarkdownString(mdBlocks);
        const md = await localizeImages(mdString.parent || "", `blog-${post.slug}`);
        post.bodyHtml = markdownToHtml(md);
        if (!post.bodyHtml.trim()) post.bodyHtml = "<p>No content yet.</p>";
      } catch (e) {
        console.warn(`  Could not fetch ${post.name}:`, e.message);
        post.bodyHtml = "<p>Content unavailable.</p>";
      }
    }

    return posts;
  } catch (e) {
    console.warn("Could not fetch blog posts:", e.message);
    return [];
  }
}

// ── main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log("Fetching Notion database...");

  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  const bioHtml = await fetchAbout();

  // Helper: query + enrich pages for a given platform (and optional category)
  // Items with status "Hidden" are filtered out entirely before building.
  async function fetchItems(platform, category) {
    const filterConditions = [
      { property: "Platform", select: { equals: platform } }
    ];
    if (category) {
      filterConditions.push({ property: "Category", select: { equals: category } });
    }

    const res = await withRetry(() => notion.databases.query({
      database_id: DATABASE_ID,
      filter: { and: filterConditions },
      sorts: [{ timestamp: "created_time", direction: "descending" }]
    }), `${category ? platform + "/" + category : platform} database`);

    const allItems = res.results.map(result => {
      const props = result.properties;
      return {
        id:           result.id,
        name:         props.Name?.title?.[0]?.plain_text || "Untitled",
        status:       props.Status?.select?.name || "",
        platform:     props.Platform?.select?.name || "",
        difficulty:   props.Difficulty?.select?.name || "",
        os:           props.OS?.select?.name || "",
        category:     props.Category?.select?.name || "",
        focus:        props.Focus?.multi_select?.map(f => f.name) || [],
        notionPageUrl: props["Notion Page"]?.url || null,
        slug:         slugify(props.Name?.title?.[0]?.plain_text || "untitled"),
        icon:         null,
        bodyHtml:     ""
      };
    });

    // Filter out Hidden entries — they should not appear on the site at all
    const items = allItems.filter(item => item.status !== "Hidden");

    const label = category ? `${platform}/${category}` : platform;
    console.log(`Found ${allItems.length} ${label} entries (${allItems.length - items.length} hidden, ${items.length} visible) — fetching content & icons...`);

    for (const page of items) {
      const contentPageId = extractContentPageId(page);
      try {
        console.log(`  [${page.status}] ${page.name} → ${contentPageId}`);
        const [pageMeta, mdBlocks] = await Promise.all([
          withRetry(() => notion.pages.retrieve({ page_id: contentPageId }), `retrieve ${page.name}`),
          // Never fetch restricted content, so it can't end up in the build.
          isRestricted(page) ? null : withRetry(() => n2m.pageToMarkdown(contentPageId), `content ${page.name}`)
        ]);
        page.icon = await downloadIcon(iconUrl(pageMeta.icon), slugify(page.platform), page.slug);
        if (!mdBlocks) continue;
        const mdString = n2m.toMarkdownString(mdBlocks);
        const md = await localizeImages(mdString.parent || "", `${slugify(page.platform)}-${page.slug}`);
        page.bodyHtml = markdownToHtml(md);
        if (!page.bodyHtml.trim()) page.bodyHtml = "<p>No content found on the linked Notion page.</p>";
      } catch (e) {
        console.warn(`  Could not fetch ${page.name}:`, e.message);
        page.icon = null;
        page.bodyHtml = "<p>Content unavailable.</p>";
      }
    }

    return items;
  }

  // Fetch sequentially, not in parallel: four concurrent streams hammering the
  // Notion API is what trips its rate limit (~3 req/s) and leaves pages blank.
  const pages       = await fetchItems("HTB", "Lab");
  const proLabPages = await fetchItems("HTB", "Pro Lab");
  const offsecLabs  = await fetchItems("OFFSEC", null);
  const blogPosts   = await fetchBlogPosts();

  // Copy favicon if present
  const faviconFile = copyFavicon();

  // ── About page at dist/index.html (root, depth=0) ──
  const aboutNav  = buildNav(0, "about");
  const aboutHtml = buildAboutPage(aboutNav, bioHtml, faviconFile);
  fs.writeFileSync(path.join(OUT_DIR, "index.html"), aboutHtml);
  console.log("Built index.html (About)");

  // ── Blog index at dist/blog/index.html (depth=1) ──
  const blogDir = path.join(OUT_DIR, "blog");
  if (!fs.existsSync(blogDir)) fs.mkdirSync(blogDir, { recursive: true });
  const blogNav  = buildNav(1, "blog");
  const blogHtml = buildBlogIndex(blogPosts, blogNav, faviconFile);
  fs.writeFileSync(path.join(blogDir, "index.html"), blogHtml);
  console.log(`Built blog/ (${blogPosts.length} posts)`);

  // ── Individual blog post pages at dist/blog/{slug}/ (depth=2) ──
  for (const post of blogPosts) {
    const postDir = path.join(OUT_DIR, "blog", post.slug);
    if (!fs.existsSync(postDir)) fs.mkdirSync(postDir, { recursive: true });
    const nav  = buildNav(2, "blog");
    const html = buildBlogPostPage(post, nav, faviconFile);
    fs.writeFileSync(path.join(postDir, "index.html"), html);
    console.log(`Built: blog/${post.slug}/`);
  }

  // ── HTB index at dist/htb/index.html (depth=1) ──
  const htbDir = path.join(OUT_DIR, "htb");
  if (!fs.existsSync(htbDir)) fs.mkdirSync(htbDir, { recursive: true });
  const htbNav  = buildNav(1, "htb");
  const htbHtml = buildIndex(pages, proLabPages, htbNav, faviconFile);
  fs.writeFileSync(path.join(htbDir, "index.html"), htbHtml);
  console.log("Built htb/index.html");

  // ── Individual writeup pages (Labs + Pro Labs) at dist/htb/{slug}/ (depth=2) ──
  for (const page of [...pages, ...proLabPages]) {
    const pageDir = path.join(OUT_DIR, "htb", page.slug);
    if (!fs.existsSync(pageDir)) fs.mkdirSync(pageDir, { recursive: true });

    const nav  = buildNav(2, "htb");
    const html = buildPage(page, nav, page.bodyHtml, faviconFile);
    fs.writeFileSync(path.join(pageDir, "index.html"), html);
    console.log(`Built: htb/${page.slug}/`);
  }

  // ── Flat platform sections: index at dist/{slug}/ + one page per writeup ──
  function buildFlatPlatform(key, slug, label, heading, items) {
    const dir = path.join(OUT_DIR, slug);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const indexHtml = buildFlatIndex(label, heading, items, buildNav(1, key), faviconFile);
    fs.writeFileSync(path.join(dir, "index.html"), indexHtml);
    console.log(`Built ${slug}/index.html (${items.length} writeups)`);

    for (const item of items) {
      const itemDir = path.join(dir, item.slug);
      if (!fs.existsSync(itemDir)) fs.mkdirSync(itemDir, { recursive: true });

      const html = buildPage(item, buildNav(2, key), item.bodyHtml, faviconFile);
      fs.writeFileSync(path.join(itemDir, "index.html"), html);
      console.log(`Built: ${slug}/${item.slug}/`);
    }
  }

  buildFlatPlatform("offsec", "offsec", "OffSec", "All Labs", offsecLabs);

  // CNAME + .nojekyll
  fs.writeFileSync(path.join(OUT_DIR, "CNAME"), "0xnrg.se");
  fs.writeFileSync(path.join(OUT_DIR, ".nojekyll"), "");

  console.log("Done. Output in ./dist/");
}

main().catch(err => { console.error(err); process.exit(1); });
