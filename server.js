const http = require('http');
const { URL } = require('url');
const { Pool } = require('pg');

const PORT = 3000;

// Configure your Neon PostgreSQL connection pool
const pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgresql://neondb_owner:npg_hu8jNG0wndlq@ep-wandering-block-ax0pmalp-pooler.c-4.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require',
});

// In-memory bell queue per normalized steward_name
const bellEventsBySteward = new Map();

function normalizeSteward(name) {
    return String(name || '').trim().toLowerCase();
}

function formatStewardMessage(info, kotNo) {
    const itemLabel = info.it_desc || info.it_code || 'Item';
    const sizeText = info.item_size ? ` (${info.item_size})` : '';
    const qtyText = info.qty !== undefined && info.qty !== null ? ` x${Number(info.qty)}` : '';
    const tableText = info.table_no ? `Table ${info.table_no}` : 'Order';
    const stewardLabel = info.steward_name ? ` for ${info.steward_name}` : '';
    return `${tableText}: ${itemLabel}${sizeText}${qtyText} is ready${stewardLabel} [KOT ${kotNo}]`;
}

function queueStewardBell(stewardName, payload) {
    const key = normalizeSteward(stewardName);
    if (!key) return;

    const list = bellEventsBySteward.get(key) || [];
    list.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        steward_name: String(stewardName).trim(),
        ring_at: new Date().toISOString(),
        ...payload,
    });
    bellEventsBySteward.set(key, list);
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function readFormBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => resolve(new URLSearchParams(body)));
        req.on('error', reject);
    });
}

function getStewardPageHtml(stewardParam) {
    const safeSteward = escapeHtml(stewardParam);
    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Steward Bell Alert</title>
    <style>
        body { font-family: Arial, sans-serif; background: #f0f3f7; margin: 0; padding: 16px; }
        .card { max-width: 520px; margin: 0 auto; background: #fff; border: 1px solid #b0b0b0; padding: 18px; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
        h2 { margin: 0 0 12px 0; font-size: 20px; }
        .row { display: flex; gap: 8px; margin-bottom: 12px; }
        input { flex: 1; padding: 10px; font-size: 16px; border: 1px solid #7f9db9; }
        button { padding: 10px 14px; font-size: 15px; cursor: pointer; border: 1px solid #555; background: #e1e1e1; }
        button.primary { background: #198754; color: #fff; border-color: #146c43; font-weight: bold; }
        .status { padding: 10px; border-radius: 4px; background: #eef4fa; margin-bottom: 14px; font-size: 14px; }
        .alert-box { border: 2px solid #198754; background: #eafaf1; padding: 14px; margin-bottom: 10px; border-radius: 4px; }
        .alert-title { font-size: 18px; font-weight: bold; color: #0f5132; margin-bottom: 4px; }
        .alert-sub { font-size: 14px; color: #222; }
    </style>
</head>
<body>
<div class="card">
    <h2>Steward Bell Receiver</h2>
    <div class="row">
        <input type="text" id="stewardInput" placeholder="Enter steward name (e.g. Kasun)" value="${safeSteward}">
        <button type="button" id="saveStewardBtn">Set</button>
    </div>
    <div class="row">
        <button type="button" id="enableAudioBtn" class="primary" style="width:100%;">Enable Bell &amp; Alerts</button>
        <button type="button" id="testBellBtn">Test Bell</button>
    </div>
    <div id="statusBox" class="status">Enter steward name and tap "Enable Bell &amp; Alerts".</div>
    <div id="alertsList"></div>
</div>

<script>
    const stewardInput = document.getElementById('stewardInput');
    const saveStewardBtn = document.getElementById('saveStewardBtn');
    const enableAudioBtn = document.getElementById('enableAudioBtn');
    const testBellBtn = document.getElementById('testBellBtn');
    const statusBox = document.getElementById('statusBox');
    const alertsList = document.getElementById('alertsList');

    const urlParams = new URLSearchParams(window.location.search);
    const initialSteward = (urlParams.get('steward') || localStorage.getItem('kot_steward_name') || '').trim();
    if (initialSteward) {
        stewardInput.value = initialSteward;
        localStorage.setItem('kot_steward_name', initialSteward);
    }

    let audioCtx = null;
    let soundEnabled = false;

    function unlockAudio() {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        if (!audioCtx) {
            audioCtx = new AudioContextClass();
        }
        if (audioCtx.state === 'suspended') {
            audioCtx.resume();
        }
        soundEnabled = true;
        updateStatus();
    }

    function playBellTone() {
        if (navigator.vibrate) {
            navigator.vibrate([300, 120, 300, 120, 450]);
        }
        if (!soundEnabled || !audioCtx) return;
        if (audioCtx.state === 'suspended') {
            audioCtx.resume();
        }

        const now = audioCtx.currentTime;
        const freqs = [880, 1318.5, 1760];
        freqs.forEach((freq, idx) => {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = idx === 0 ? 'triangle' : 'sine';
            osc.frequency.setValueAtTime(freq, now);

            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.exponentialRampToValueAtTime(0.22 / (idx + 1), now + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.1);

            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.start(now);
            osc.stop(now + 1.15);
        });
    }

    function escapeText(val) {
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function addAlertCard(ev) {
        const div = document.createElement('div');
        div.className = 'alert-box';
        const fallbackText =
            'Table ' + (ev.table_no || '-') +
            ' — ' + (ev.it_desc || ev.it_code || 'Item') +
            (ev.item_size ? ' (' + ev.item_size + ')' : '') +
            (ev.qty ? ' x' + Number(ev.qty) : '');
        const text = ev.message || fallbackText;
        div.innerHTML =
            '<div class="alert-title">' + escapeText(text) + '</div>' +
            '<div class="alert-sub">KOT: ' + escapeText(ev.kot_no || '-') + ' | Steward: ' + escapeText(ev.steward_name || '-') + '</div>';
        alertsList.prepend(div);
    }

    function updateStatus() {
        const name = stewardInput.value.trim();
        if (!name) {
            statusBox.textContent = 'Please enter a steward name.';
            return;
        }
        statusBox.textContent =
            (soundEnabled ? 'Bell READY' : 'Bell MUTED (tap Enable Bell)') +
            ' — Listening for "' + name + '"...';
    }

    saveStewardBtn.addEventListener('click', () => {
        const name = stewardInput.value.trim();
        localStorage.setItem('kot_steward_name', name);
        const nextUrl = new URL(window.location.href);
        if (name) {
            nextUrl.searchParams.set('steward', name);
        } else {
            nextUrl.searchParams.delete('steward');
        }
        window.history.replaceState({}, '', nextUrl.toString());
        updateStatus();
    });

    enableAudioBtn.addEventListener('click', () => {
        unlockAudio();
        playBellTone();
    });

    testBellBtn.addEventListener('click', () => {
        unlockAudio();
        const activeSteward = stewardInput.value.trim() || 'Steward';
        playBellTone();
        addAlertCard({
            table_no: 'TEST',
            it_desc: 'Test Bell Ring',
            item_size: '',
            qty: 1,
            kot_no: 'TEST-001',
            steward_name: activeSteward,
            message: 'Table TEST: Test Bell Ring x1 is ready for ' + activeSteward + ' [KOT TEST-001]',
        });
    });

    async function pollBell() {
        const name = stewardInput.value.trim();
        if (!name) return;
        try {
            const res = await fetch('/api/bell-events?steward=' + encodeURIComponent(name), { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            if (Array.isArray(data.events) && data.events.length > 0) {
                data.events.forEach(ev => addAlertCard(ev));
                playBellTone();
            }
        } catch (err) {
            // Ignore transient network errors while polling
        }
    }

    updateStatus();
    setInterval(pollBell, 2000);
</script>
</body>
</html>
`;
}

const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
    const pathname = parsedUrl.pathname;
    const searchParams = parsedUrl.searchParams;

    if (pathname === '/steward' && req.method === 'GET') {
        const stewardParam = searchParams.get('steward') || '';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(getStewardPageHtml(stewardParam));
        return;
    }

    if (pathname === '/api/bell-events' && req.method === 'GET') {
        const stewardKey = normalizeSteward(searchParams.get('steward') || '');
        const events = stewardKey ? (bellEventsBySteward.get(stewardKey) || []) : [];
        if (stewardKey) {
            bellEventsBySteward.set(stewardKey, []);
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ events }));
        return;
    }

    if (pathname === '/update-status' && req.method === 'POST') {
        try {
            const postData = await readFormBody(req);
            const kotNo = (postData.get('req_no') || '').trim();
            const itemCode = (postData.get('item_code') || '').trim();
            const itemSize = (postData.get('item_size') || '').trim();

            // 1. Update the 'kot' table matching kot_no + it_code + item_size
            await pool.query(
                `UPDATE kot
                 SET status = 'HNDto STU'
                 WHERE kot_no = $1
                   AND it_code = $2
                   AND COALESCE(item_size, '') = $3`,
                [kotNo, itemCode, itemSize]
            );

            // 2. Fetch kot + ord_req details including steward_name
            const kotResult = await pool.query(
                `SELECT k.req_no,
                        k.it_code,
                        COALESCE(k.item_size, '') AS item_size,
                        k.table_no,
                        k.it_desc,
                        k.qty,
                        COALESCE(NULLIF(TRIM(k.steward_name), ''), NULLIF(TRIM(o.steward_name), '')) AS steward_name
                 FROM kot k
                 LEFT JOIN ord_req o
                   ON o.req_no = k.req_no
                  AND o.it_code = k.it_code
                  AND COALESCE(o.item_size, '') = COALESCE(k.item_size, '')
                 WHERE k.kot_no = $1
                   AND k.it_code = $2
                   AND COALESCE(k.item_size, '') = $3
                 LIMIT 1`,
                [kotNo, itemCode, itemSize]
            );

            if (kotResult.rows.length > 0) {
                const info = kotResult.rows[0];
                const now = new Date();

                // 3. Update 'ord_req' matching req_no + it_code + item_size
                if (info.req_no) {
                    await pool.query(
                        `UPDATE ord_req
                         SET status = 'HNDto STU', time_b_k_out = $4
                         WHERE req_no = $1
                           AND it_code = $2
                           AND COALESCE(item_size, '') = $3`,
                        [info.req_no, info.it_code, info.item_size, now]
                    );
                }

                // 4. Build message and queue bell ring for the relevant steward
                const message = formatStewardMessage(info, kotNo);
                queueStewardBell(info.steward_name, {
                    kot_no: kotNo,
                    req_no: info.req_no || '',
                    table_no: info.table_no || '',
                    it_code: info.it_code || '',
                    it_desc: info.it_desc || '',
                    item_size: info.item_size || '',
                    qty: info.qty ?? 1,
                    message,
                });
            }
        } catch (err) {
            console.error('Error updating status:', err);
        }

        res.writeHead(302, { 'Location': '/' });
        res.end();
        return;
    }

    if (pathname === '/edit-item' && req.method === 'POST') {
        try {
            const postData = await readFormBody(req);
            const origKotNo = (postData.get('orig_kot_no') || '').trim();
            const origItCode = (postData.get('orig_it_code') || '').trim();
            const origItemSize = (postData.get('orig_item_size') || '').trim();

            const newItemSize = (postData.get('new_item_size') || '').trim();
            const newQty = parseFloat(postData.get('new_qty'));
            const newStatus = (postData.get('new_status') || '').trim();

            const safeQty = Number.isFinite(newQty) ? newQty : 0;

            // 1. Update 'kot' matching original kot_no + it_code + item_size
            const kotUpdate = await pool.query(
                `UPDATE kot
                 SET item_size = $1,
                     qty = $2,
                     status = COALESCE(NULLIF($3, ''), status)
                 WHERE kot_no = $4
                   AND it_code = $5
                   AND COALESCE(item_size, '') = $6
                 RETURNING req_no, it_code`,
                [newItemSize, safeQty, newStatus, origKotNo, origItCode, origItemSize]
            );

            // 2. Sync 'ord_req' if req_no exists
            if (kotUpdate.rows.length > 0) {
                const { req_no: actualReqNo, it_code: actualItemCode } = kotUpdate.rows[0];
                if (actualReqNo) {
                    await pool.query(
                        `UPDATE ord_req
                         SET item_size = $1,
                             qty = $2,
                             status = COALESCE(NULLIF($3, ''), status)
                         WHERE req_no = $4
                           AND it_code = $5
                           AND COALESCE(item_size, '') = $6`,
                        [newItemSize, safeQty, newStatus, actualReqNo, actualItemCode, origItemSize]
                    );
                }
            }
        } catch (err) {
            console.error('Error editing KOT item:', err);
        }

        res.writeHead(302, { 'Location': '/' });
        res.end();
        return;
    }

    const search = searchParams.get('search') || '';
    const tableFilter = searchParams.get('table') || 'all';
    const reqNoFilter = searchParams.get('reqno') || 'all';

    try {
        const result = await pool.query('SELECT * FROM kot ORDER BY kot_date DESC');
        const kotRows = result.rows;

        const uniqueTables = [...new Set(kotRows.map(item => item.table_no).filter(v => v !== null && v !== undefined && v !== ''))];

        let rowsForReqDropdown = kotRows;
        if (tableFilter !== 'all') {
            rowsForReqDropdown = kotRows.filter(row => String(row.table_no) === String(tableFilter));
        }
        const uniqueReqNos = [...new Set(rowsForReqDropdown.map(item => item.kot_no).filter(Boolean))];

        const searchLower = search.toLowerCase();
        const filteredRows = kotRows.filter(row => {
            const matchesSearch = search === '' ||
                (row.kot_no && row.kot_no.toLowerCase().includes(searchLower)) ||
                (row.it_code && row.it_code.toLowerCase().includes(searchLower)) ||
                (row.it_desc && row.it_desc.toLowerCase().includes(searchLower)) ||
                (row.item_size && row.item_size.toLowerCase().includes(searchLower)) ||
                (row.table_no && String(row.table_no).toLowerCase().includes(searchLower));

            const matchesTable = tableFilter === 'all' || String(row.table_no) === String(tableFilter);
            const matchesReqNo = reqNoFilter === 'all' || row.kot_no === reqNoFilter;

            return matchesSearch && matchesTable && matchesReqNo;
        });

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <title>KOT Grid</title>
                <style>
                    body { font-family: Arial, sans-serif; background-color: #e6e6e6; margin: 0; padding: 20px; }
                    .container { background-color: #ffffff; border: 1px solid #b0b0b0; padding: 20px; box-shadow: 0px 0px 10px rgba(0,0,0,0.1); }
                    .header-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px; }
                    .header-title { font-size: 18px; font-weight: bold; color: #000; text-transform: uppercase; }
                    .controls-bar { display: flex; gap: 10px; margin-bottom: 15px; align-items: center; flex-wrap: wrap; }
                    .search-input, .dropdown-select { padding: 6px; border: 1px solid #7f9db9; }
                    .search-input { width: 250px; }
                    table.kot-grid { width: 100%; border-collapse: collapse; background-color: #ffffff; }
                    table.kot-grid th, table.kot-grid td { border: 1px solid #b0b0b0; padding: 8px 10px; font-size: 13px; text-align: left; }
                    table.kot-grid th { background-color: #d1d8e0; color: #000; font-weight: bold; }
                    table.kot-grid tr:nth-child(even) { background-color: #f4f8fb; }
                    .status-kitchen { color: #0066cc; font-weight: bold; }
                    .status-pending { color: #cc0000; font-weight: bold; }
                    .status-hnd { color: #008000; font-weight: bold; }
                    .btn-filter { padding: 6px 12px; background: #e0e0e0; border: 1px solid #adadad; cursor: pointer; text-decoration: none; color: #000; font-size: 13px; }
                    .btn-action { background: #f0f0f0; border: 1px solid #7f9db9; padding: 3px 6px; cursor: pointer; font-size: 11px; margin-top: 4px; display: inline-block; color: #0066cc; text-decoration: none; }
                    .btn-action:hover { background: #e0e0e0; }
                    .edit-panel { display: none; margin-top: 15px; padding: 12px; background: #f4f8fb; border: 1px solid #7f9db9; }
                    .edit-panel input, .edit-panel select { padding: 5px; border: 1px solid #7f9db9; margin-right: 8px; }
                    .muted-note { font-size: 12px; color: #555; }
                </style>
            </head>
            <body>
            <div class="container">
                <div class="header-bar">
                    <div class="header-title">KOT</div>
                    <span class="muted-note">Auto-refreshing every 10s (pauses while editing)</span>
                </div>
                
                <form id="filterForm" method="GET" action="/" class="controls-bar">
                    <input type="text" name="search" id="searchBox" class="search-input" placeholder="Search by Kot No, Item, Description, Size..." value="${escapeHtml(search)}">
                    
                    <select name="table" class="dropdown-select" onchange="this.form.submit()">
                        <option value="all">All Tables</option>
                        ${uniqueTables.map(t => `<option value="${escapeHtml(t)}" ${String(tableFilter) === String(t) ? 'selected' : ''}>Table ${escapeHtml(t)}</option>`).join('')}
                    </select>

                    <select name="reqno" class="dropdown-select" onchange="this.form.submit()">
                        <option value="all">All Kot Nos</option>
                        ${uniqueReqNos.map(r => `<option value="${escapeHtml(r)}" ${reqNoFilter === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
                    </select>

                    <button type="submit" class="btn-filter">Filter</button>
                    <button type="button" class="btn-filter" onclick="window.location.reload()">Refresh Now</button>
                    <a href="/" class="btn-filter" style="display:inline-block; text-align:center;">Clear Filters</a>
                </form>

                <table class="kot-grid">
                    <thead>
                        <tr>
                            <th style="width: 40px;">#</th>
                            <th>Kot No</th>
                            <th>KOT Date & Time</th>
                            <th>Table No</th>
                            <th>Item Code</th>
                            <th>Item Description</th>
                            <th>Item Size</th>
                            <th>Qty</th>
                            <th>Status</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${filteredRows.length > 0 ? filteredRows.map((row, index) => {
                            let statusHtml = escapeHtml(row.status || 'PENDING');
                            if (!row.status || row.status === 'PENDING') {
                                statusHtml = `
                                    <span class="status-pending">PENDING</span><br>
                                    <form method="POST" action="/update-status" style="margin:0;">
                                        <input type="hidden" name="req_no" value="${escapeHtml(row.kot_no || '')}">
                                        <input type="hidden" name="item_code" value="${escapeHtml(row.it_code || '')}">
                                        <input type="hidden" name="item_size" value="${escapeHtml(row.item_size || '')}">
                                        <button type="submit" class="btn-action">[HND to STD]</button>
                                    </form>
                                `;
                            } else if (row.status === 'HND to STD' || row.status === 'HNDto STU') {
                                statusHtml = `<span class="status-hnd">${escapeHtml(row.status)}</span>`;
                            }

                            const qtyVal = row.qty ? Number(row.qty).toFixed(2) : '0.00';

                            return `
                                <tr>
                                    <td>${index + 1}</td>
                                    <td>${escapeHtml(row.kot_no || '')}</td>
                                    <td>${escapeHtml(row.kot_date ? String(row.kot_date).replace('T', ' ').substring(0, 19) : '')}</td>
                                    <td>${escapeHtml(row.table_no || '')}</td>
                                    <td>${escapeHtml(row.it_code || '')}</td>
                                    <td>${escapeHtml(row.it_desc || '')}</td>
                                    <td>${escapeHtml(row.item_size || '')}</td>
                                    <td>${qtyVal}</td>
                                    <td>${statusHtml}</td>
                                    <td>
                                        <button type="button" class="btn-action"
                                            data-kot="${escapeHtml(row.kot_no || '')}"
                                            data-code="${escapeHtml(row.it_code || '')}"
                                            data-desc="${escapeHtml(row.it_desc || '')}"
                                            data-size="${escapeHtml(row.item_size || '')}"
                                            data-qty="${escapeHtml(row.qty ?? 0)}"
                                            data-status="${escapeHtml(row.status || 'PENDING')}"
                                            onclick="openEditPanel(this)">[Edit]</button>
                                    </td>
                                </tr>
                            `;
                        }).join('') : '<tr><td colspan="10" style="text-align:center;">No records found</td></tr>'}
                    </tbody>
                </table>

                <form id="editPanel" class="edit-panel" method="POST" action="/edit-item">
                    <strong>Edit KOT Item:</strong>
                    <span id="editLabel" style="margin: 0 10px; font-weight: bold;"></span>
                    <input type="hidden" name="orig_kot_no" id="origKotNo">
                    <input type="hidden" name="orig_it_code" id="origItCode">
                    <input type="hidden" name="orig_item_size" id="origItemSize">

                    <label>Size: <input type="text" name="new_item_size" id="newItemSize" style="width: 80px;"></label>
                    <label>Qty: <input type="number" step="any" name="new_qty" id="newQty" style="width: 80px;" required></label>
                    <label>Status:
                        <select name="new_status" id="newStatus">
                            <option value="PENDING">PENDING</option>
                            <option value="HNDto STU">HNDto STU</option>
                        </select>
                    </label>
                    <button type="submit" class="btn-filter">[Save]</button>
                    <button type="button" class="btn-filter" onclick="closeEditPanel()">[Cancel]</button>
                </form>
            </div>

            <script>
                let isEditing = false;

                function openEditPanel(btn) {
                    isEditing = true;
                    const kot = btn.getAttribute('data-kot') || '';
                    const code = btn.getAttribute('data-code') || '';
                    const size = btn.getAttribute('data-size') || '';
                    const qty = btn.getAttribute('data-qty') || '0';
                    const status = btn.getAttribute('data-status') || 'PENDING';

                    document.getElementById('origKotNo').value = kot;
                    document.getElementById('origItCode').value = code;
                    document.getElementById('origItemSize').value = size;

                    document.getElementById('newItemSize').value = size;
                    document.getElementById('newQty').value = qty;
                    document.getElementById('newStatus').value = status;

                    document.getElementById('editLabel').textContent = kot + ' / ' + code + ' (' + (size || 'No Size') + ')';
                    document.getElementById('editPanel').style.display = 'block';
                }

                function closeEditPanel() {
                    isEditing = false;
                    document.getElementById('editPanel').style.display = 'none';
                }

                setInterval(() => {
                    const active = document.activeElement;
                    const typingInSearch = active && active.id === 'searchBox' && active.value.trim() !== '';
                    if (!isEditing && !typingInSearch) {
                        window.location.reload();
                    }
                }, 10000);
            </script>
            </body>
            </html>
        `);
    } catch (err) {
        console.error('Render error:', err);
        res.writeHead(500, { 'Content-Type': 'text/html' });
        res.end('<h1>Database Error</h1><p>' + err.message + '</p>');
    }
});

server.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
