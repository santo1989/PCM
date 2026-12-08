// BI Report: port of reports/power_bi_report.blade.php (the Power BI report embedded in a frame; nothing is read from Firestore).
import { h } from '../ui.js';

const SRC = 'https://app.powerbi.com/reportEmbed?reportId=9147031d-2911-4fb8-b04a-16abd0f0ce2b&autoAuth=true&ctid=a1f9fe87-d35d-4a23-ad73-6d612ea9e617';

export async function render(el) {
    el.replaceChildren(h('div', { class: 'container' }, h('iframe', { title: 'MonthlyCost', width: '99%', height: '500px', src: SRC, frameborder: '0', allowfullscreen: true })));
}
