/**
 * 리포트 PDF — A안 '밤하늘 먹빛' 디자인 (2026-12-09 다듬음)
 * Claude 글은 마크다운 없이 줄바꿈·빈 줄로만 제목을 나눈다(지시문 규칙). 그 모양을 읽어서 배치를 정한다:
 *   - 제목 줄이 두 줄 연달아 나오면 첫 줄은 장 제목, 둘째 줄은 장 부제
 *   - '도미넌트 플래닛'·'~파트'·'마무리 메시지'·'오프닝' 같은 이름은 장 제목 — 장마다 새 쪽에서 시작
 *   - 그 밖의 짧은 한 줄은 소제목(행성·기둥 이름 등)
 *   - '이럴 때 빛납니다: …' 처럼 짧은 이름 뒤 쌍점으로 시작하는 문단은 상자(주의·조심은 붉은 톤)
 * 앞쪽에 차례 + 출생 데이터(점성: 행성 표·차트 그림, 사주: 네 기둥) 한 쪽을 넣는다.
 * 한글 글꼴은 서버(크롬)에 없어서 웹 글꼴(마루부리 제목·Pretendard 본문)을 불러온 뒤 PDF 로 찍는다.
 */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TITLES = { light: '네이탈 성향 리포트', premium: '프리미엄 점성 리포트', saju: '사주 리포트', saju_premium: '프리미엄 점성 + 사주 리포트' };

const PLANET_KO = { Sun: '태양', Moon: '달', Mercury: '수성', Venus: '금성', Mars: '화성', Jupiter: '목성', Saturn: '토성', Uranus: '천왕성', Neptune: '해왕성', Pluto: '명왕성', Ascendant: '상승점', Midheaven: '중천점(MC)', Node: '노드', 'True Node': '노드', Chiron: '키론' };
const SIGN_KO = { Aries: '양자리', Taurus: '황소자리', Gemini: '쌍둥이자리', Cancer: '게자리', Leo: '사자자리', Virgo: '처녀자리', Libra: '천칭자리', Scorpio: '전갈자리', Sagittarius: '궁수자리', Capricorn: '염소자리', Aquarius: '물병자리', Pisces: '물고기자리' };
const CHAPTER_RE = /(도미넌트|플래닛$|파트$|메시지$|오프닝|마무리|총평|들어가며|맺음|^Part\s*[A-E]|^제?\s*\d+\s*(장|부)\b)/i;

/** 모델이 가끔 깨진 글자(U+FFFD)를 낸다 — 아는 자리는 바로잡고 나머지는 지운다 */
function clean(t) {
  return String(t || '').replace(/\r/g, '')
    .replace(/이�+할 때/g, '이럴 때').replace(/�+/g, '')
    .replace(/^\s*(#{1,6}|\*\*|---+|>)\s*/gm, '').replace(/\*\*/g, '');
}

function isHeadingLine(p) {
  if (p.includes('\n')) return false;
  if (p.length > 42) return false;
  if (/[:：]\s*\S/.test(p) && p.length > 20) return false;
  // 문장이 둘 이상이면 본문
  if ((p.match(/[.?!。]\s/g) || []).length >= 1) return false;
  return true;
}

/** 본문 → 블록 목록 [{t:'ch'|'sub'|'h3'|'p'|'box', …}] */
function blocks(text) {
  const raw = clean(text).split(/\n{2,}/).map(s => s.trim()).filter(Boolean);
  // 한 블록 안에 '제목\n본문' 처럼 붙어 온 것은 떼어 낸다
  const ps = [];
  for (const b of raw) {
    const lines = b.split('\n');
    if (lines.length > 1 && isHeadingLine(lines[0].trim()) && lines.slice(1).join(' ').length > 60) { ps.push(lines[0].trim()); ps.push(lines.slice(1).join('\n').trim()); }
    else ps.push(b);
  }
  const out = [];
  if (ps.length && isHeadingLine(ps[0]) && /리포트$/.test(ps[0])) ps.shift();
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (i === ps.length - 1 && isHeadingLine(p) && /[?？.]$|요$/.test(p)) { out.push({ t: 'p', text: p }); continue; }
    // '년주(年柱): 계해, 뿌리와 조상의 기운' 처럼 한 줄짜리 '이름: 설명' 은 소제목
    const lab = !p.includes('\n') && p.length <= 54 && !/[.?!。]$/.test(p) && p.match(/^([^:：\n]{2,16})[:：]\s*(.+)$/);
    if (lab) { out.push({ t: 'h3', text: lab[1].trim() + ' · ' + lab[2].trim() }); continue; }
    const box = p.match(/^([^:：\n]{2,16})[:：]\s*([\s\S]+)$/);
    if (box && !isHeadingLine(p)) { out.push({ t: 'box', label: box[1].trim(), text: box[2].trim(), warn: /주의|조심|피할|경계|약점|그림자/.test(box[1]) }); continue; }
    if (!isHeadingLine(p)) { out.push({ t: 'p', text: p }); continue; }
    const next = ps[i + 1];
    const prev = out[out.length - 1];
    if (prev && prev.t === 'ch' && !prev.sub && !/[,，]/.test(p) && !/(자리|하우스)/.test(p) && !/\s[-–—]\s/.test(p)) { prev.sub = p; continue; }            // 장 제목 바로 다음 줄 = 부제
    if (CHAPTER_RE.test(p) || (next && isHeadingLine(next) && !CHAPTER_RE.test(next))) { out.push({ t: 'ch', text: p }); continue; }
    out.push({ t: 'h3', text: p });
  }
  return out;
}

function renderBlocks(bs, chapNo) {
  let html = '', open = false;
  const close = () => { if (open) { html += '</div>'; open = false; } };
  for (const b of bs) {
    if (b.t === 'ch') {
      close();
      chapNo.n++;
      html += `<section class="chap${chapNo.n === 1 ? ' first' : ''}"><div class="no">CHAPTER ${String(chapNo.n).padStart(2, '0')}</div><h2>${esc(b.text)}</h2>${b.sub ? `<div class="sub">${esc(b.sub)}</div>` : ''}<div class="rule"></div></section>`;
      chapNo.list.push(b.text);
    } else if (b.t === 'h3') {
      close();
      html += `<div class="card"><h3>${esc(b.text)}</h3>`; open = true;
    } else if (b.t === 'h4') {
      html += `<h4>${esc(b.text)}</h4>`;
    } else if (b.t === 'box') {
      html += `<div class="box${b.warn ? ' warn' : ''}"><div class="bl">${esc(b.label)}</div><div class="bt">${esc(b.text).replace(/\n/g, '<br>')}</div></div>`;
    } else {
      html += `<p>${esc(b.text).replace(/\n/g, '<br>')}</p>`;
    }
  }
  close();
  return html;
}

/** 워커 차트 그림의 보라·파랑 톤을 A안 색으로 (보라 금지 규칙) */
const CHART_COLORS = { '#9b8fff': '#8fb5ad', '#e05c55': '#c9725f', '#7dc47f': '#8fb08a', '#5ba3e0': '#7f9fc0', '#6666aa': '#8a8270', '#666688': '#6e6858', '#444466': '#3d3b36', '#333355': '#2e2d2a', '#2a2a4a': '#12151f', '#aaaacc': '#cfc6b2', '#8888cc': '#a59d8c', '#4488ee': '#7f9fc0', '#ee4444': '#e8826f', '#44dd88': '#9fc49a', '#0d0d1a': '#12151f', '#1e1e36': '#24232a' };
// 별자리·행성 기호는 그림 이모지로 나오지 않게 글자 모양(U+FE0E)으로 — 글꼴은 Noto Sans Symbols
function recolor(svg) { return String(svg || '').replace(/#[0-9a-fA-F]{6}/g, c => CHART_COLORS[c.toLowerCase()] || c).replace(/([☉☽☿♀♂-♇♈-♓☊☋⚷])️?/g, '$1︎'); }

function planetTable(planets) {
  if (!Array.isArray(planets) || !planets.length) return '';
  const rows = planets.filter(p => PLANET_KO[p.name]).map(p => {
    const deg = Math.floor(+p.normDegree || 0), min = Math.round(((+p.normDegree || 0) - deg) * 60);
    return `<tr><td>${PLANET_KO[p.name]}</td><td>${SIGN_KO[p.sign] || esc(p.sign)}</td><td>${deg}° ${String(min).padStart(2, '0')}′</td><td>${p.house ? p.house + '하우스' : ''}</td><td>${String(p.isRetro) === 'true' ? '역행' : ''}</td></tr>`;
  }).join('');
  return `<table class="pt"><thead><tr><th>천체</th><th>별자리</th><th>각도</th><th>하우스</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
}

// ── 오행 색 ──────────────────────────────────────────────
// 천간·지지를 자리로 구분해서 본다(천간 '신'=辛 금, 지지 '신'=申 금 — 겹쳐도 자리로 갈린다).
const EL_CLASS = { 목: 'e-wood', 화: 'e-fire', 토: 'e-earth', 금: 'e-metal', 수: 'e-water' };
const STEM_EL = {
  갑: '목', 을: '목', 병: '화', 정: '화', 무: '토', 기: '토', 경: '금', 신: '금', 임: '수', 계: '수',
  甲: '목', 乙: '목', 丙: '화', 丁: '화', 戊: '토', 己: '토', 庚: '금', 辛: '금', 壬: '수', 癸: '수',
};
const BRANCH_EL = {
  자: '수', 축: '토', 인: '목', 묘: '목', 진: '토', 사: '화', 오: '화', 미: '토', 신: '금', 유: '금', 술: '토', 해: '수',
  子: '수', 丑: '토', 寅: '목', 卯: '목', 辰: '토', 巳: '화', 午: '화', 未: '토', 申: '금', 酉: '금', 戌: '토', 亥: '수',
};
const elCell = (ch, map) => {
  const el = map[ch];
  return `<div class="pv${el ? ' ' + EL_CLASS[el] : ''}">${esc(ch)}</div>`;
};

function pillarTable(pl) {
  let o = pl; try { if (typeof pl === 'string') o = JSON.parse(pl); } catch { return ''; }
  if (!o || !o.day) return '';
  const cols = [['시주', o.hour], ['일주', o.day], ['월주', o.month], ['연주', o.year]];
  const cards = cols.map(([k, v]) => {
    const t = String(v || '-');
    return `<div class="pl${k === '일주' ? ' me' : ''}"><div class="pk">${k}</div>`
      + elCell(t.charAt(0), STEM_EL) + elCell(t.charAt(1), BRANCH_EL) + `</div>`;
  }).join('');
  // 색만 칠하면 무슨 뜻인지 알 수 없어서 아래에 작은 풀이를 붙인다
  const key = ['목', '화', '토', '금', '수']
    .map(e => `<span class="${EL_CLASS[e]}">${e}</span>`).join('<i>·</i>');
  return `<div class="pillars">${cards}</div><div class="el-key">${key}</div>`;
}

export function reportHtml({ product, payload, parts, svg, planets }) {
  const p = payload;
  const birth = `${p.year}년 ${p.month}월 ${p.day}일 ${String(p.hour).padStart(2, '0')}:${String(p.min).padStart(2, '0')} · ${esc(p.birth_place_text || p.place || '')}`;
  const chap = { n: 0, list: [] };
  const all = parts.map(pt => blocks(pt.text));
  // 여러 번 나오는 소제목('일상에서 활용하기' 등)은 작은 머리말로 — 차례에도 안 넣는다
  const cnt = {};
  for (const bs of all) for (const b of bs) if (b.t === 'h3') cnt[b.text] = (cnt[b.text] || 0) + 1;
  for (const bs of all) for (const b of bs) if (b.t === 'h3' && cnt[b.text] > 1) b.t = 'h4';
  const body = all.map(bs => renderBlocks(bs, chap)).join('\n');
  // 장 제목이 적으면(사주 글처럼) 소제목으로 차례를 만든다
  const tocItems = chap.list.length >= 3 ? chap.list : all.flat().filter(b => b.t === 'ch' || b.t === 'h3').map(b => b.text.split(' · ')[0]).slice(0, 14);
  const saju = /saju/.test(product) ? pillarTable(p.saju_pillars) : '';
  const astro = product !== 'saju';
  const toc = tocItems.map((t, i) => `<li><span class="tn">${String(i + 1).padStart(2, '0')}</span>${esc(t)}</li>`).join('');
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.css">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Symbols&family=Noto+Sans+Symbols+2&family=Noto+Sans+KR:wght@400;600&family=Noto+Serif+KR:wght@400;700&display=block">
<style>
@font-face{font-family:'MB','Noto Serif KR',serif;font-weight:400;src:url(https://hangeul.pstatic.net/hangeul_static/webfont/MaruBuri/MaruBuri-Regular.woff2) format('woff2');}
@font-face{font-family:'MB','Noto Serif KR',serif;font-weight:700;src:url(https://hangeul.pstatic.net/hangeul_static/webfont/MaruBuri/MaruBuri-Bold.woff2) format('woff2');}
*{box-sizing:border-box}
html,body{margin:0;background:#12151f;color:#ece4d2;font-family:'Pretendard','Noto Sans KR','MB',sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.wrap{padding:0 22mm}
/* 표지 */
.cover{height:263mm;padding:0 24mm;display:flex;flex-direction:column;justify-content:center;position:relative;overflow:hidden;page-break-after:always}
.orbit{position:absolute;border:1px solid rgba(201,164,92,.22);border-radius:50%}
.logo{font-family:'MB','Noto Serif KR',serif;font-weight:700;letter-spacing:.35em;color:#c9a45c;font-size:12pt;margin-bottom:34mm}
.cover .kind{font-size:9.5pt;letter-spacing:.3em;color:#a59d8c;margin-bottom:4mm}
.cover h1{font-family:'MB','Noto Serif KR',serif;font-weight:700;font-size:30pt;line-height:1.3;color:#e9d9b0;margin:0 0 12mm;word-break:keep-all}
.cover .who{font-family:'MB','Noto Serif KR',serif;font-size:17pt;color:#ece4d2;margin-bottom:3mm}
.cover .birth{font-size:10.5pt;color:#a59d8c;line-height:1.8}
.cover .line{width:36mm;height:1px;background:#c9a45c;margin:12mm 0 8mm}
.cover .note{position:absolute;left:24mm;right:24mm;bottom:22mm;font-size:8.5pt;color:#7d7666;line-height:1.7}
/* 차례·데이터 */
.intro{page-break-after:always}
.sec-lbl{font-family:'MB','Noto Serif KR',serif;font-size:9.5pt;letter-spacing:.3em;color:#c9a45c;margin:0 0 5mm}
.toc{list-style:none;margin:0 0 8mm;padding:0;border-top:1px solid rgba(201,164,92,.3)}
.toc li{font-family:'MB','Noto Serif KR',serif;font-size:12pt;color:#e9d9b0;padding:2.6mm 0;border-bottom:1px solid rgba(201,164,92,.15)}
.toc .tn{display:inline-block;width:12mm;font-family:'Pretendard';font-size:9.5pt;color:#c9a45c;letter-spacing:.1em}
.chart{text-align:center;margin:2mm 0 6mm}
.chart svg{width:84mm;height:84mm}
.chart svg text{font-family:'Noto Sans Symbols','Noto Sans Symbols 2','Pretendard',sans-serif!important}
.pt{width:100%;border-collapse:collapse;font-size:9.5pt;margin-top:2mm}
.pt th{font-weight:500;color:#a59d8c;text-align:left;padding:1.5mm 2.5mm;border-bottom:1px solid rgba(201,164,92,.35);font-size:8.5pt;letter-spacing:.05em}
.pt tr{break-inside:avoid}
.pt td{padding:1.5mm 2.5mm;border-bottom:1px solid rgba(255,255,255,.06);color:#ddd5c2}
.pt td:first-child{color:#e9d9b0;font-weight:600}
.pillars{display:flex;gap:4mm;justify-content:center;margin:4mm 0 10mm}
.pl{width:28mm;border:1px solid rgba(201,164,92,.3);border-radius:3mm;padding:4mm 0;text-align:center;background:#1a1e2b}
.pl.me{border-color:#c9a45c;background:#202536}
.pk{font-size:8.5pt;color:#a59d8c;margin-bottom:2mm;letter-spacing:.1em}
.pv{font-family:'MB','Noto Serif KR',serif;font-weight:700;font-size:22pt;color:#e9d9b0;line-height:1.35}
/* 오행 색 — 먹빛 바탕에서 다섯이 다 보이는 값(피코랩 야간 팔레트와 같게) */
.pv.e-wood{color:#5fd38a}.pv.e-fire{color:#f2897a}.pv.e-earth{color:#e3bd62}.pv.e-metal{color:#cdd3dd}.pv.e-water{color:#73a9e8}
.el-key{text-align:center;font-size:8pt;letter-spacing:.18em;margin:-7mm 0 9mm;color:#7d7666}
.el-key i{font-style:normal;margin:0 2.5mm;color:#4a4740}
.el-key .e-wood{color:#5fd38a}.el-key .e-fire{color:#f2897a}.el-key .e-earth{color:#e3bd62}.el-key .e-metal{color:#cdd3dd}.el-key .e-water{color:#73a9e8}
/* 장 */
.chap{padding-top:14mm;margin-bottom:9mm;break-after:avoid;page-break-after:avoid;break-inside:avoid}
.chap.first{padding-top:4mm}
.chap .no{font-size:9pt;letter-spacing:.35em;color:#c9a45c;margin-bottom:5mm}
.chap h2{font-family:'MB','Noto Serif KR',serif;font-weight:700;font-size:23pt;color:#e9d9b0;margin:0;line-height:1.35;word-break:keep-all}
.chap .sub{font-family:'MB','Noto Serif KR',serif;font-size:12pt;color:#a59d8c;margin-top:3mm;word-break:keep-all}
.chap .rule{width:24mm;height:1px;background:#c9a45c;margin-top:8mm}
.card{margin:0 0 9mm}
.card h3+p{break-before:avoid}
h4{font-size:9.5pt;font-weight:600;letter-spacing:.12em;color:#c9a45c;margin:6mm 0 2.5mm;break-after:avoid;page-break-after:avoid}
h3{font-family:'MB','Noto Serif KR',serif;font-weight:700;color:#e9d9b0;font-size:14pt;margin:0 0 4mm;padding-left:4mm;border-left:2px solid #c9a45c;line-height:1.4;page-break-after:avoid;word-break:keep-all}
p{font-size:10.8pt;line-height:1.95;margin:0 0 4.5mm;color:#ddd5c2;word-break:keep-all;orphans:3;widows:3}
.box{margin:0 0 3.5mm;padding:4mm 5mm;border-radius:2.5mm;background:#1a1e2b;border:1px solid rgba(159,196,154,.28);page-break-inside:avoid}
.box.warn{border-color:rgba(232,130,111,.3)}
.bl{font-size:9pt;font-weight:600;letter-spacing:.06em;color:#9fc49a;margin-bottom:1.5mm}
.box.warn .bl{color:#e8826f}
.bt{font-size:10.3pt;line-height:1.85;color:#ddd5c2;word-break:keep-all}
.end{margin-top:16mm;padding:8mm 0 0;border-top:1px solid rgba(201,164,92,.3);font-size:9.5pt;color:#a59d8c;line-height:1.8;page-break-inside:avoid}
.end b{font-family:'MB','Noto Serif KR',serif;color:#e9d9b0;font-weight:700;font-size:11pt}
</style></head><body>
<section class="cover">
  <div class="orbit" style="width:160mm;height:160mm;right:-60mm;top:-45mm"></div>
  <div class="orbit" style="width:105mm;height:105mm;right:-32mm;top:-18mm;border-color:rgba(201,164,92,.14)"></div>
  <div class="orbit" style="width:60mm;height:60mm;left:-22mm;bottom:40mm;border-color:rgba(201,164,92,.1)"></div>
  <div class="logo">FORTUNA</div>
  <div class="kind">PERSONAL REPORT</div>
  <h1>${esc(TITLES[product] || 'FORTUNA 리포트')}</h1>
  <div class="who">${esc(p.client_name)} 님</div>
  <div class="birth">${birth}</div>
  <div class="line"></div>
  <div class="birth">작성일 ${esc(String(p.now || '').slice(0, 10))}</div>
  <div class="note">본 리포트는 출생 정보로 계산한 ${astro ? '점성' : ''}${astro && saju ? '·' : ''}${saju ? '사주' : ''} 데이터를 바탕으로, 자기 이해를 돕기 위해 작성되었습니다. 미래를 단정하지 않으며 참고용으로 읽어 주세요. · picolab.kr</div>
</section>
<section class="intro wrap">
  <div class="sec-lbl">CONTENTS</div>
  <ul class="toc">${toc}</ul>
  ${saju ? `<div class="sec-lbl">사주 네 기둥</div>${saju}` : ''}
  ${astro && svg ? `<div class="sec-lbl">출생 차트</div><div class="chart">${recolor(svg)}</div>` : ''}
  ${astro && !saju ? planetTable(planets) : ''}
</section>
<div class="wrap">
${body}
<div class="end"><b>${esc(p.client_name)} 님, 끝까지 읽어 주셔서 고맙습니다.</b><br>더 묻고 싶은 것이 있으면 피코랩(picolab.kr)에서 상담사와 1:1로 이야기할 수 있어요.</div>
</div>
</body></html>`;
}

/** HTML → PDF (Vercel 에서는 @sparticuz/chromium, 내 PC 에서는 설치된 크롬) */
export async function htmlToPdf(html) {
  const puppeteer = (await import('puppeteer-core')).default;
  let browser;
  if (process.env.VERCEL) {
    const chromium = (await import('@sparticuz/chromium')).default;
    browser = await puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  } else {
    browser = await puppeteer.launch({ channel: 'chrome', headless: true });
  }
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 45000 });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    const bar = (inner) => `<div style="-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#12151f;width:100%;height:100%;margin:0;padding:0 22mm;display:flex;align-items:center;justify-content:space-between;font-size:7pt;color:#7d7666;font-family:sans-serif;letter-spacing:.15em">${inner}</div>`;
    return await page.pdf({
      format: 'A4', printBackground: true, displayHeaderFooter: true,
      margin: { top: '14mm', bottom: '16mm', left: '0', right: '0' },
      headerTemplate: `<style>html{-webkit-print-color-adjust:exact}#header{padding:0!important;margin:0!important}</style>${bar('')}`,
      footerTemplate: `<style>html{-webkit-print-color-adjust:exact}#footer{padding:0!important;margin:0!important}</style>${bar('<span>FORTUNA</span><span class="pageNumber"></span>')}`,
    });
  } finally { await browser.close(); }
}
