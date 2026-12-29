if (typeof flatpickr !== 'undefined') {
    flatpickr.localize({
        weekdays: {
            shorthand: ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'],
            longhand: ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
        },
        months: {
            shorthand: ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'],
            longhand: ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
        },
        firstDayOfWeek: 0,
        rangeSeparator: ' ถึง ',
        weekAbbreviation: 'สป.',
        scrollTitle: 'เลื่อนเพื่อเพิ่มหรือลด',
        toggleTitle: 'คลิกเพื่อสลับ',
        amPM: ['AM', 'PM'],
        yearAriaLabel: 'ปี',
        monthAriaLabel: 'เดือน',
        hourAriaLabel: 'ชั่วโมง',
        minuteAriaLabel: 'นาที',
        time_24hr: true
    });
}


// Ensure crisp favicon on every page
(function ensureFavicon() {
    try {
        if (typeof document === 'undefined' || !document.head) return;
        if (!document.querySelector('link[rel="icon"]')) {
            var fav = document.createElement('link');
            fav.rel = 'icon';
            fav.type = 'image/png';
            fav.href = '/favicon.png';
            document.head.appendChild(fav);
        }
    } catch (e) {}
})();

var currentUser = null;

function checkAuth() {
    // api.js provides API.getUser() — reads from localStorage or sessionStorage
    if (typeof API !== 'undefined') {
        currentUser = API.getUser();
        if (currentUser && (currentUser.needs_onboarding === true || currentUser.onboarding_completed === false || currentUser.onboarding_completed === 0)) {
            if (typeof window !== 'undefined' && window.location && !window.location.pathname.includes('login')) {
                window.location.href = 'login.html';
                return false;
            }
        }
        if (currentUser && (currentUser.must_change_password === true || currentUser.must_change_password === 1 || currentUser.mustChangePassword === true)) {
            if (typeof window !== 'undefined' && window.location && !window.location.pathname.includes('change-password') && !window.location.pathname.includes('login')) {
                // Verify with backend first in case admin already unlocked must_change_password
                API.get('/api/auth/me').then(function(res) {
                    if (res && res.success && res.data) {
                        if (!res.data.must_change_password) {
                            currentUser.must_change_password = false;
                            currentUser.mustChangePassword = false;
                            API.setUser(currentUser);
                            window.location.reload();
                        } else {
                            window.location.href = 'change-password.html';
                        }
                    } else {
                        window.location.href = 'change-password.html';
                    }
                }).catch(function() {
                    window.location.href = 'change-password.html';
                });
                return false;
            }
        }
        return !!API.getToken();
    }
    return false;
}

function getCurrentUser() {
    if (!currentUser) checkAuth();
    return currentUser;
}

function hasPermission(requiredRoles) {
    var user = getCurrentUser();
    if (!user) return false;
    if (user.role === 'super_admin' || user.role === 'admin') return true;
    if (!requiredRoles || requiredRoles.length === 0) return true;
    return requiredRoles.indexOf(user.role) !== -1;
}

function hasModulePermission(module, level) {
    var user = getCurrentUser();
    if (!user) return false;
    if (user.role === 'super_admin' || user.role === 'admin') return true;
    var perms = user.permissions;
    if (!perms || typeof perms !== 'object') return false;
    var userLevel = perms[module];
    if (!userLevel) return false;
    var levelOrder = { view: 1, create: 2, edit: 3, delete: 4, admin: 5 };
    return (levelOrder[userLevel] || 0) >= (levelOrder[level] || 0);
}

function validatePasswordPolicy(password) {
    if (!password) return 'กรุณาระบุรหัส PIN หรือรหัสผ่าน';
    // Allow numeric PIN 6-8 digits
    if (/^\d{6,8}$/.test(password)) return null;
    if (password.length < 8) return 'รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร (หรือ PIN ตัวเลข 6-8 หลัก)';
    if (!/[a-zA-Z]/.test(password)) return 'รหัสผ่านต้องมีตัวอักษรภาษาอังกฤษอย่างน้อย 1 ตัว (หรือใช้ PIN ตัวเลข 6-8 หลัก)';
    if (!/[0-9]/.test(password)) return 'รหัสผ่านต้องมีตัวเลขอย่างน้อย 1 ตัว';
    return null;
}

function requireAuth() {
    return checkAuth();
}

function redirectToLogin() {
    window.location.href = 'login.html';
}

function requireAdmin() {
    if (!requireAuth()) { redirectToLogin(); return false; }
    if (!hasPermission(['admin', 'super_admin'])) {
        alert('คุณไม่มีสิทธิ์เปิดหน้านี้');
        window.location.href = 'dashboard.html';
        return false;
    }
    return true;
}


function setActiveMenu() {
    try {
        var currentPage = window.currentPage || 'dashboard';
        document.querySelectorAll('.sidebar-item').forEach(function (el) { el.classList.remove('active'); });
        var active = document.querySelector('.sidebar-item[data-page="' + currentPage + '"]');
        if (active) {
            active.classList.add('active');
            var parentGroup = active.closest('.sidebar-group');
            if (parentGroup) {
                parentGroup.classList.add('active');
                var btn = parentGroup.querySelector('.sidebar-group-header');
                if (btn) btn.setAttribute('aria-expanded', 'true');
            }
        }
        // Mobile bottom navigation active state
        var matchedBottom = false;
        document.querySelectorAll('.mbn-item[data-page]').forEach(function (el) {
            var pages = (el.getAttribute('data-page') || '').split(',');
            if (pages.indexOf(currentPage) !== -1) {
                el.classList.add('active');
                matchedBottom = true;
            } else {
                el.classList.remove('active');
            }
        });
        var moreBtn = document.getElementById('mbn-more-btn');
        if (moreBtn) {
            if (!matchedBottom) moreBtn.classList.add('active');
            else moreBtn.classList.remove('active');
        }
        // legacy support for QR pages
        document.querySelectorAll('.nav-btn').forEach(function (btn) { btn.classList.remove('active'); });
        var activeBtn = document.querySelector('.nav-btn[data-page="' + currentPage + '"]');
        if (activeBtn) activeBtn.classList.add('active');
    } catch (e) {}
}

function initMenu() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setActiveMenu);
    else setActiveMenu();
}
initMenu();

/* ── CRISP VECTOR SVG ICON SYSTEM (Lucide-style 1.8px stroke) ── */
var _PPK_ICONS = {
    'home': '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
    'file-plus': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/>',
    'calendar': '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    'clipboard': '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6"/><path d="M9 16h4"/>',
    'qr': '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M20 14v3h-3"/><path d="M14 20h7"/>',
    'fuel': '<path d="M3 22V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M15 10h2a2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h0a1 1 0 0 0 1-1v-7l-3-3"/><path d="M2 22h14"/><rect x="6" y="8" width="6" height="4" rx="0.5"/>',
    'receipt': '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/>',
    'book': '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    'wrench': '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    'bell': '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    'search-check': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="m8.5 11 1.7 1.7 3.3-3.4"/>',
    'alert': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    'star': '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    'scale': '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="10" y1="9" x2="8" y2="9"/>',
    'bar-chart': '<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>',
    'trending-up': '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    'truck': '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
    'car': '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
    'user': '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    'users': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    'shield': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    'key': '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    'settings': '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    'gauge': '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    'history': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    'database': '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    'help': '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    'logout': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    'menu': '<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/>',
    'chevron-down': '<polyline points="6 9 12 15 18 9"/>',
    'arrow-left': '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
    'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
    'login': '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/>'
};

window.PPKIcon = function(name, extraClass) {
    var body = _PPK_ICONS[name] || _PPK_ICONS['file-text'];
    return '<span class="ppk-ico' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24">' + body + '</svg></span>';
};

function renderQROnlyNavigation() {
    var carQuery = '';
    try {
        var params = new URLSearchParams(window.location.search);
        var carId = params.get('car') || params.get('car_id') || '';
        if (carId) carQuery = '?car=' + encodeURIComponent(carId);
    } catch (e) {}
    var loggedIn = checkAuth();
    return '<div class="nav">' +
        (carQuery
            ? '<a class="nav-btn" href="qr-hub.html' + carQuery + '" data-page="qr-hub">' + PPKIcon('truck', 'ppk-ico-sm') + ' หน้าหลักรถ</a>'
            : '<a class="nav-btn" href="qr-scan.html" data-page="qr-scan">' + PPKIcon('qr', 'ppk-ico-sm') + ' สแกน QR</a>') +
        '<a class="nav-btn" href="qr-usage-record.html' + carQuery + '" data-page="qr-usage-record">' + PPKIcon('car', 'ppk-ico-sm') + ' ใช้รถ</a>' +
        '<a class="nav-btn" href="qr-fuel-record.html' + carQuery + '" data-page="qr-fuel-record">' + PPKIcon('fuel', 'ppk-ico-sm') + ' น้ำมัน</a>' +
        '<a class="nav-btn" href="qr-daily-check.html' + carQuery + '" data-page="qr-daily-check">' + PPKIcon('wrench', 'ppk-ico-sm') + ' ตรวจสภาพ</a>' +
        (loggedIn
            ? '<a class="nav-btn nav-btn-app" href="dashboard.html">' + PPKIcon('home', 'ppk-ico-sm') + ' แอปหลัก</a>'
            : '<a class="nav-btn nav-btn-app" href="login.html">' + PPKIcon('login', 'ppk-ico-sm') + ' เข้าสู่ระบบ</a>') +
        '</div>';
}

function renderMobileBottomNav() {
    var user = getCurrentUser();
    if (!user) return '';
    var isDriver = user.role === 'driver' || !!user.driver_id;
    var hasQueue = hasModulePermission('queue', 'edit') || hasPermission(['admin', 'super_admin']);
    var hasRepair = hasModulePermission('repair', 'view') || hasPermission(['admin', 'super_admin']);

    var items = [];
    var isPureDriver = isDriver && !hasPermission(['admin', 'super_admin']);
    if (isPureDriver) {
        items = [
            { href: 'dashboard.html?dtab=today', dtab: 'today', page: 'dashboard', icon: 'home', label: 'งานวันนี้' },
            { href: 'dashboard.html?dtab=upcoming', dtab: 'upcoming', page: 'driver-history', icon: 'calendar', label: 'คิวอนาคต' },
            { href: 'qr-scan.html?mode=auto', dtab: 'scan', page: 'qr-scan', icon: 'qr', label: 'สแกนเข้า-ออก' },
            { href: 'qr-daily-check.html', dtab: 'daily-check', page: 'qr-daily-check', icon: 'search-check', label: 'ตรวจสภาพ' },
            { href: 'qr-fuel-record.html', dtab: 'fuel', page: 'qr-fuel-record', icon: 'fuel', label: 'เติมน้ำมัน' }
        ];
    } else if (hasQueue || hasPermission(['admin', 'super_admin'])) {
        items = [
            { href: 'dashboard.html', page: 'dashboard', icon: 'home', label: 'หน้าแรก' },
            { href: 'queue-manage.html', page: 'queue,queue-calendar', icon: 'calendar', label: 'จัดคิว' },
            { href: 'vehicle-request.html?v=2', page: 'vehicle-request', icon: 'file-plus', label: 'ขอใช้รถ' },
            { href: hasRepair ? 'repair.html' : 'reports.html', page: hasRepair ? 'repair' : 'reports', icon: hasRepair ? 'wrench' : 'bar-chart', label: hasRepair ? 'งานซ่อม' : 'รายงาน' }
        ];
    } else {
        items = [
            { href: 'dashboard.html', page: 'dashboard', icon: 'home', label: 'หน้าแรก' },
            { href: 'vehicle-request.html?v=2', page: 'vehicle-request', icon: 'file-plus', label: 'ขอใช้รถ' },
            { href: 'evaluate-trip.html', page: 'evaluate-trip', icon: 'star', label: 'ประเมิน' },
            { href: 'notifications.html', page: 'notifications', icon: 'bell', label: 'แจ้งเตือน' }
        ];
    }

    var html = '<nav class="mobile-bottom-nav' + (isPureDriver ? ' mbn-driver-5' : '') + '" id="mobile-bottom-nav" aria-label="เมนูหลักมือถือ"' + (isPureDriver ? ' style="grid-template-columns:repeat(5,1fr);"' : '') + '>';
    items.forEach(function (it) {
        var clickAttr = (it.dtab === 'today' || it.dtab === 'upcoming')
            ? (' data-dtab="' + it.dtab + '" onclick="if(typeof window.switchDriverTab===\'function\'){event.preventDefault();window.switchDriverTab(\'' + it.dtab + '\');}"')
            : (it.dtab ? (' data-dtab="' + it.dtab + '"') : '');
        html += '<a class="mbn-item' + (it.cls ? ' ' + it.cls : '') + '" href="' + it.href + '" data-page="' + it.page + '"' + clickAttr + '>' +
            '<span class="mbn-icon">' + PPKIcon(it.icon) + '</span>' +
            '<span class="mbn-label">' + it.label + '</span>' +
            '</a>';
    });
    if (!isPureDriver) {
        html += '<button type="button" class="mbn-item" id="mbn-more-btn" data-sidebar-toggle="1" aria-label="เมนูทั้งหมด">' +
            '<span class="mbn-icon">' + PPKIcon('menu') + '</span>' +
            '<span class="mbn-label">เมนู</span>' +
            '</button>';
    }
    html += '</nav>';
    return html;
}

function _sidebarItem(href, page, icon, label) {
    return '<a class="sidebar-item" href="' + href + '" data-page="' + page + '">' +
        '<span class="si-icon">' + PPKIcon(icon) + '</span>' +
        '<span class="si-label">' + label + '</span>' +
        '</a>';
}

function _sidebarSection(title) {
    return '<div class="sidebar-section-title">' + title + '</div>';
}

function _sidebarGroupBegin(id, title, icon) {
    return '<div class="sidebar-group" id="sg-' + id + '">' +
           '<button type="button" class="sidebar-group-header" aria-expanded="false" onclick="toggleSidebarGroup(\'' + id + '\')">' +
           '<span class="si-icon">' + PPKIcon(icon || 'clipboard') + '</span>' +
           '<span class="si-label">' + title + '</span>' +
           '<span class="si-chevron">' + PPKIcon('chevron-down') + '</span>' +
           '</button>' +
           '<div class="sidebar-group-content" id="sg-content-' + id + '">';
}

function _sidebarGroupEnd() {
    return '</div></div>';
}

window.toggleSidebarGroup = function(id) {
    var group = document.getElementById('sg-' + id);
    if (group) {
        var isActive = group.classList.toggle('active');
        var btn = group.querySelector('.sidebar-group-header');
        if (btn) btn.setAttribute('aria-expanded', isActive ? 'true' : 'false');
    }
};

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderNavigation() {
    var user = getCurrentUser();
    if (!user) return '';

    var roleLabel = { super_admin: 'ผู้ดูแลสูงสุด', admin: 'ผู้ดูแลระบบ', manager: 'ผู้จัดการ', vehicle: 'หัวหน้างานยานพาหนะ', driver: 'พนักงานขับรถ', staff: 'ผู้ขอใช้รถ / เจ้าหน้าที่', requester: 'ผู้ขอใช้รถ', viewer: 'ผู้ขอใช้รถ' };
    var safeDisplayName = escapeHtml(user.display_name || user.full_name || user.username || '');
    var initials = escapeHtml((user.display_name || user.full_name || user.username || '?').charAt(0).toUpperCase());

    var nav = '';
    // Brand
    nav += '<a class="sidebar-brand" href="dashboard.html">' +
        '<div class="sidebar-brand-icon"><img src="icon-192.png" alt="PPK DriveHub" style="width:100%;height:100%;object-fit:cover;display:block;"></div>' +
        '<div class="sidebar-brand-text">' +
        '<div class="sidebar-brand-title">PPK DriveHub</div>' +
        '<div class="sidebar-brand-sub">ระบบจัดการยานพาหนะ</div>' +
        '</div></a>';

    // User info
    nav += '<div class="sidebar-user">' +
        '<div class="sidebar-user-avatar">' + initials + '</div>' +
        '<div class="sidebar-user-info">' +
        '<div class="sidebar-user-name">' + safeDisplayName + '</div>' +
        '<div class="sidebar-user-role">' + escapeHtml(roleLabel[user.role] || user.role || '') + '</div>' +
        '</div></div>';

    nav += '<nav class="sidebar-nav">';

    // ── เมนูเฉพาะพนักงานขับรถ (สุภาพ เป็นทางการ กระชับ เข้าใจง่าย) ──
    if (user.role === 'driver' && !hasPermission(['admin', 'super_admin'])) {
        nav += _sidebarItem('dashboard.html?dtab=today', 'dashboard', 'home', 'งานวันนี้');
        nav += _sidebarItem('dashboard.html?dtab=upcoming', 'driver-upcoming', 'calendar', 'คิวอนาคต');
        nav += _sidebarItem('dashboard.html?dtab=past', 'driver-past', 'history', 'ประวัติการปฏิบัติงาน');
        nav += _sidebarItem('qr-scan.html?mode=auto', 'qr-scan', 'qr', 'สแกนเข้า-ออกยานพาหนะ');
        nav += _sidebarItem('qr-daily-check.html', 'qr-daily-check', 'search-check', 'ตรวจสภาพรถประจำวัน');
        nav += _sidebarItem('dashboard.html?dtab=today&open=arrival', 'arrival', 'map-pin', 'บันทึกภาพถึงปลายทาง');
        nav += _sidebarItem('qr-fuel-record.html', 'fuel-record', 'fuel', 'บันทึกการเติมน้ำมัน');
        nav += _sidebarItem('repair.html', 'repair', 'wrench', 'แจ้งซ่อมยานพาหนะ');
        nav += _sidebarItem('dashboard.html?dtab=stats', 'driver-stats', 'bar-chart', 'สถิติการปฏิบัติงาน');
        nav += _sidebarItem('dashboard.html?dtab=leave', 'driver-leave', 'user', 'แจ้งลางาน (ระงับคิวอัตโนมัติ)');
        nav += '<div class="sidebar-divider"></div>';
        nav += _sidebarItem('profile.html', 'profile', 'user', 'ข้อมูลส่วนตัว');
        nav += '<a class="sidebar-item sidebar-item-logout" href="#" onclick="logout();return false;">' +
            '<span class="si-icon">' + PPKIcon('logout') + '</span><span class="si-label">ออกจากระบบ</span></a>';
        nav += '</nav>';
        return nav;
    }

    // ── หน้าแรกและขอใช้รถ ──
    nav += _sidebarItem('dashboard.html', 'dashboard', 'home', 'หน้าแรก');
    if (user.role !== 'driver') nav += _sidebarItem('vehicle-request.html?v=2', 'vehicle-request', 'file-plus', 'ขอใช้รถ');

    // ── 1. คิวและการใช้รถ ──
    var hasQueue = hasModulePermission('queue', 'edit') || hasPermission(['admin']);
    var hasUsage = hasModulePermission('usage_log', 'view') || hasPermission(['admin']);
    var hasHistory = user.driver_id || user.role === 'driver' || hasPermission(['admin']);
    var hasRepair = hasModulePermission('repair', 'view') || hasPermission(['admin']);
    var isDriver = user.role === 'driver' || !!user.driver_id;
    var canScanQR = hasUsage || hasRepair || user.role === 'driver' || hasPermission(['admin']);

    if (hasQueue || hasUsage || hasHistory || canScanQR) {
        nav += _sidebarGroupBegin('queue', 'คิวและการใช้รถ', 'calendar');
        if (hasQueue) nav += _sidebarItem('queue-manage.html', 'queue', 'calendar', 'จัดการคิวรถ');
        if (hasUsage) nav += _sidebarItem('usage-log.html', 'usage-log', 'clipboard', 'บันทึกการใช้รถ');
        if (hasHistory) nav += _sidebarItem('driver-history.html', 'driver-history', 'history', 'คิวและประวัติส่วนตัว');
        if (canScanQR) nav += _sidebarItem('qr-scan.html', 'qr-scan', 'qr', 'สแกน QR Code');
        nav += _sidebarGroupEnd();
    }

    // ── 2. ระบบน้ำมัน ──
    if (hasModulePermission('fuel', 'view') || hasPermission(['admin'])) {
        nav += _sidebarGroupBegin('fuel', 'ระบบน้ำมัน', 'fuel');
        nav += _sidebarItem('fuel-record.html', 'fuel-record', 'fuel', 'บันทึกเติมน้ำมัน');
        nav += _sidebarItem('fuel-reconcile.html', 'fuel-reconcile', 'receipt', 'เปรียบเทียบบิลน้ำมัน');
        nav += _sidebarItem('fuel-ledger.html', 'fuel-ledger', 'book', 'ทะเบียนควบคุมน้ำมัน');
        nav += _sidebarGroupEnd();
    }

    // ── 3. ระบบซ่อม ──
    if (hasRepair || isDriver) {
        nav += _sidebarGroupBegin('repair', 'ระบบซ่อมและตรวจสภาพ', 'wrench');
        if (hasRepair) {
            nav += _sidebarItem('repair.html', 'repair', 'wrench', 'งานซ่อม');
            nav += _sidebarItem('repair-history.html', 'repair-history', 'history', 'ประวัติซ่อม');
            nav += _sidebarItem('maintenance-alerts.html', 'maintenance-alerts', 'bell', 'แจ้งเตือนครบกำหนด');
            nav += _sidebarItem('repair-inspection.html', 'repair-inspection', 'search-check', 'ตรวจสภาพ');
        } else if (isDriver) {
            nav += _sidebarItem('repair.html', 'repair', 'wrench', 'แจ้งซ่อม');
        }
        nav += _sidebarItem('incident.html', 'incident', 'alert', 'รายงานเหตุการณ์');
        nav += _sidebarGroupEnd();
    }

    // ── 4. ระบบประเมิน ──
    nav += _sidebarGroupBegin('evaluation', 'ระบบประเมิน', 'star');
    nav += _sidebarItem('evaluation-guide.html', 'evaluation-guide', 'book', 'เกณฑ์และคำอธิบาย');
    nav += _sidebarItem('evaluate-trip.html', 'evaluate-trip', 'file-plus', 'ประเมินโดยผู้ใช้บริการ');
    nav += _sidebarItem('driver-performance.html', 'driver-performance', 'scale', 'ประเมินโดยกรรมการ/สถิติ');
    nav += _sidebarItem('print-executive-summary.html', 'print-executive-summary', 'file-text', 'สรุปผลประเมินเสนอ ผอ.');
    nav += _sidebarGroupEnd();

    // ── 5. รายงานและสถิติ ──
    if (hasModulePermission('reports', 'view') || hasPermission(['admin'])) {
        nav += _sidebarGroupBegin('reports', 'รายงานและสถิติ', 'bar-chart');
        nav += _sidebarItem('reports.html', 'reports', 'bar-chart', 'รายงานและสถิติ');
        nav += _sidebarItem('vehicle-timeline.html', 'vehicle-timeline', 'car', 'ไทม์ไลน์รถ');
        nav += _sidebarItem('executive-dashboard.html', 'executive-dashboard', 'trending-up', 'Dashboard ผู้บริหาร');
        nav += _sidebarItem('basic-info.html', 'basic-info', 'clipboard', 'ข้อมูลรถและพนักงาน');
        nav += _sidebarGroupEnd();
    }

    // ── ข้อมูลยานพาหนะและพนักงานขับรถ ──
    var hasVehicles = hasModulePermission('vehicles', 'view') || hasPermission(['admin']);
    var hasDrivers = hasModulePermission('drivers', 'view') || hasPermission(['admin']);
    if (hasVehicles || hasDrivers) {
        nav += _sidebarGroupBegin('fleet', 'ยานพาหนะและคนขับ', 'truck');
        if (hasVehicles) nav += _sidebarItem('vehicles.html', 'vehicles', 'truck', 'ข้อมูลรถ');
        if (hasDrivers) nav += _sidebarItem('drivers.html', 'drivers', 'users', 'ข้อมูลพนักงานขับรถ');
        if (hasVehicles) nav += _sidebarItem('tax-insurance.html', 'tax-insurance', 'file-text', 'ภาษี/ประกัน/ตรอ.');
        if (hasVehicles) nav += _sidebarItem('qr-manage.html', 'qr-manage', 'qr', 'จัดการ QR Code');
        nav += _sidebarGroupEnd();
    }

    // ── 6. ตั้งค่าส่วนตัว ──
    nav += _sidebarGroupBegin('profile', 'ตั้งค่าส่วนตัว', 'user');
    nav += _sidebarItem('profile.html', 'profile', 'user', 'โปรไฟล์ของฉัน');
    nav += _sidebarItem('notifications.html', 'notifications', 'bell', 'การแจ้งเตือน');
    nav += _sidebarItem('change-password.html', 'change-password', 'key', 'เปลี่ยนรหัสผ่าน');
    nav += _sidebarGroupEnd();

    // ── 7. ผู้ดูแลระบบ ──
    if (hasPermission(['admin', 'super_admin'])) {
        nav += _sidebarGroupBegin('admin', 'ผู้ดูแลระบบ', 'shield');

        nav += '<div class="sidebar-sub-label">ผู้ใช้งาน</div>';
        nav += _sidebarItem('user-management.html', 'user-management', 'users', 'จัดการผู้ใช้');

        nav += '<div class="sidebar-sub-label">ระบบ</div>';
        nav += _sidebarItem('admin-settings.html', 'settings', 'settings', 'ตั้งค่าระบบ');
        nav += _sidebarItem('mileage-correction.html', 'mileage-correction', 'gauge', 'แก้ไขเลขไมล์');
        nav += _sidebarItem('audit-log.html', 'audit-log', 'history', 'บันทึกกิจกรรม');
        nav += _sidebarItem('backup-recovery.html', 'backup-recovery', 'database', 'สำรอง/กู้คืน');
        nav += _sidebarGroupEnd();

        // ── ดูมุมมองตามบทบาท ──
        nav += '<div class="sidebar-divider"></div>';
        nav += '<div class="sidebar-section-title">ดูมุมมองตามบทบาท</div>';
        nav += '<div class="role-preview-group">';
        nav += '<button class="role-preview-btn" onclick="previewRole(\'admin\')"><span class="rp-icon">' + PPKIcon('shield') + '</span>ผู้ดูแลระบบ</button>';
        nav += '<button class="role-preview-btn" onclick="previewRole(\'manager\')"><span class="rp-icon">' + PPKIcon('clipboard') + '</span>ผู้จัดการ</button>';
        nav += '<button class="role-preview-btn" onclick="previewRole(\'driver\')"><span class="rp-icon">' + PPKIcon('car') + '</span>พนักงานขับรถ</button>';
        nav += '<button class="role-preview-btn" onclick="previewRole(\'requester\')"><span class="rp-icon">' + PPKIcon('file-plus') + '</span>ผู้ขอใช้รถ</button>';
        nav += '</div>';
    }

    // ── ช่วยเหลือ ──
    nav += _sidebarGroupBegin('help', 'ช่วยเหลือ', 'help');
    nav += _sidebarItem('user-guide.html', 'user-guide', 'book', 'วิธีใช้งาน');
    nav += _sidebarItem('glossary.html', 'glossary', 'file-text', 'อภิธานศัพท์');
    nav += _sidebarGroupEnd();

    nav += '<div class="sidebar-divider"></div>';
    nav += '<a class="sidebar-item sidebar-item-logout" href="#" onclick="logout();return false;">' +
        '<span class="si-icon">' + PPKIcon('logout') + '</span><span class="si-label">ออกจากระบบ</span></a>';

    nav += '</nav>';
    return nav;
}

function logout() {
    if (confirm('ต้องการออกจากระบบหรือไม่?')) {
        if (typeof API !== 'undefined') {
            API.post('/api/auth/logout').catch(() => {});
            API.clearAuth();
        }
        window.location.href = 'login.html';
    }
}

function _attachDriverBottomNavAndHighlight() {
    var user = getCurrentUser();
    if (!user || user.role !== 'driver' || hasPermission(['admin', 'super_admin'])) return;
    if (!document.getElementById('mobile-bottom-nav')) {
        var wrap = document.createElement('div');
        wrap.innerHTML = renderMobileBottomNav();
        var bn = wrap.firstElementChild;
        if (bn) {
            document.body.appendChild(bn);
            document.body.classList.add('has-bottom-nav');
            document.body.style.paddingBottom = 'calc(72px + env(safe-area-inset-bottom, 0px))';
        }
    }
    var bnEl = document.getElementById('mobile-bottom-nav');
    if (!bnEl) return;
    var p = (window.location.pathname || '').toLowerCase();
    var sp = new URLSearchParams(window.location.search || '');
    var activeKey = 'today';
    if (p.indexOf('qr-fuel-record') !== -1) activeKey = 'fuel';
    else if (p.indexOf('qr-daily-check') !== -1) activeKey = 'daily-check';
    else if (p.indexOf('qr-scan') !== -1 || p.indexOf('qr-usage-record') !== -1) activeKey = 'scan';
    else if (p.indexOf('dashboard') !== -1) {
        var dt = sp.get('dtab') || 'today';
        activeKey = (dt === 'upcoming' || dt === 'schedule' || dt === 'past' || dt === 'stats') ? 'upcoming' : (dt === 'today' ? 'today' : '');
    } else {
        activeKey = '';
    }
    bnEl.querySelectorAll('.mbn-item[data-dtab]').forEach(function (a) {
        a.classList.toggle('active', activeKey !== '' && a.getAttribute('data-dtab') === activeKey);
    });
}

function renderNav() {
    var pathname = (window.location && window.location.pathname) ? window.location.pathname : '';
    var isQRFieldPage = /(qr-usage-record|qr-fuel-record|qr-daily-check)/i.test(pathname);
    var _uNav = (typeof getCurrentUser === 'function') ? getCurrentUser() : null;
    var _isPureDrv = _uNav && _uNav.role === 'driver' && !hasPermission(['admin', 'super_admin']);

    if (isQRFieldPage) {
        // Focused Field Kiosk Mode: for logged-in drivers, show clear Back + Home bar AND persistent 5-tab bottom nav
        document.body.classList.add('qr-page');
        var qrNavContainer = document.getElementById('navigation');
        if (qrNavContainer) {
            if (_isPureDrv) {
                var pageLbl = pathname.indexOf('fuel') !== -1 ? 'บันทึกการเติมน้ำมัน' : (pathname.indexOf('daily-check') !== -1 ? 'ตรวจสภาพรถประจำวัน' : (pathname.indexOf('usage') !== -1 ? 'บันทึกการใช้รถ' : 'บันทึกภาคสนาม'));
                qrNavContainer.innerHTML =
                    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:#fff;border-bottom:1px solid #e2e8f0;position:sticky;top:0;z-index:50;">' +
                      '<a href="dashboard.html?dtab=today" onclick="if(history.length>1){history.back();return false;}" style="display:inline-flex;align-items:center;gap:4px;min-height:38px;padding:6px 12px;border-radius:10px;border:1.5px solid #cbd5e1;background:#f8fafc;color:#0f172a;font-size:0.86rem;font-weight:700;text-decoration:none;">← กลับ</a>' +
                      '<strong style="font-size:0.94rem;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + pageLbl + '</strong>' +
                      '<a href="dashboard.html?dtab=today" style="display:inline-flex;align-items:center;gap:4px;min-height:38px;padding:6px 12px;border-radius:10px;border:1.5px solid #bae6fd;background:#e0f2fe;color:#0369a1;font-size:0.84rem;font-weight:700;text-decoration:none;">🏠 หน้าแรก</a>' +
                    '</div>';
            } else {
                var guestPageLbl = pathname.indexOf('fuel') !== -1 ? 'บันทึกการเติมน้ำมัน' : (pathname.indexOf('daily-check') !== -1 ? 'ตรวจสภาพรถประจำวัน' : 'บันทึกการใช้รถ');
                qrNavContainer.innerHTML =
                    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:#fff;border-bottom:1px solid #e2e8f0;position:sticky;top:0;z-index:50;">' +
                      '<strong style="font-size:0.92rem;color:#0369a1;">PPK DriveHub</strong>' +
                      '<span style="font-size:0.86rem;font-weight:700;color:#0f172a;">' + guestPageLbl + '</span>' +
                    '</div>';
            }
            setActiveMenu();
        }
        if (_isPureDrv) _attachDriverBottomNavAndHighlight();
        return;
    }

    if (window.REQUIRE_AUTH === false) {
        // Public/Help pages: if user is logged in, show full sidebar; otherwise show compact top nav
        if (!checkAuth()) {
            var navContainer = document.getElementById('navigation');
            if (navContainer) {
                navContainer.innerHTML = renderQROnlyNavigation();
                setActiveMenu();
            }
            return;
        }
    }

    // Redirect to login if not authenticated on auth-required pages
    if (window.REQUIRE_AUTH === true && !checkAuth()) {
        if (currentUser && (currentUser.must_change_password === true || currentUser.must_change_password === 1 || currentUser.mustChangePassword === true)) {
            return;
        }
        window.location.href = 'login.html';
        return;
    }

    // Full sidebar layout — rebuild body structure
    var body = document.body;
    var oldContainer = body.querySelector('.container');
    if (!oldContainer) {
        // Standalone page without .container (e.g. change-password, qr-scan, print pages): ensure an escape bar exists
        if (!document.querySelector('.standalone-topbar, .no-print-topbar, .scan-topbar') && !/login|register|forgot-password|index/i.test(pathname)) {
            var mustChange = currentUser && (currentUser.must_change_password === true || currentUser.must_change_password === 1 || currentUser.mustChangePassword === true);
            var stBar = document.createElement('div');
            stBar.className = 'standalone-topbar no-print';
            stBar.innerHTML = mustChange
                ? '<span style="font-weight:600;font-size:.92rem;display:inline-flex;align-items:center;gap:6px;">' + PPKIcon('key', 'ppk-ico-sm') + ' ตั้งรหัสผ่านใหม่</span><button type="button" class="standalone-back-btn" onclick="logout()">' + PPKIcon('logout', 'ppk-ico-sm') + ' ออกจากระบบ</button>'
                : '<a class="standalone-back-btn" href="dashboard.html" onclick="if(history.length>1){history.back();return false;}">' + PPKIcon('arrow-left', 'ppk-ico-sm') + ' กลับหน้าหลัก</a><a class="standalone-back-btn" href="dashboard.html">' + PPKIcon('home', 'ppk-ico-sm') + ' หน้าแรก</a>';
            body.insertBefore(stBar, body.firstChild);
        }
        if (_isPureDrv && !/login|register|forgot-password|change-password/i.test(pathname)) {
            _attachDriverBottomNavAndHighlight();
        }
        return;
    }

    // Extract inner parts from old container
    var headerEl = oldContainer.querySelector('.header');
    var navEl = oldContainer.querySelector('#navigation, #commonNav, #nav');

    // Remove old #navigation placeholder (sidebar will live outside .container)
    if (navEl) navEl.parentNode.removeChild(navEl);

    // Build sidebar element
    var sidebar = document.createElement('div');
    sidebar.className = 'sidebar';
    sidebar.id = 'sidebar';
    sidebar.innerHTML = renderNavigation();

    // Build overlay (mobile)
    var overlay = document.createElement('div');
    overlay.className = 'sidebar-overlay';
    overlay.id = 'sidebar-overlay';
    overlay.addEventListener('click', function () {
        sidebar.classList.remove('open');
        overlay.classList.remove('open');
    });

    // Build topbar
    var user = getCurrentUser();
    var initials = user ? (user.full_name || user.display_name || user.username || '?').charAt(0).toUpperCase() : '?';
    var rawPageTitle = headerEl ? (headerEl.querySelector('h1') || {}).textContent || document.title : document.title;
    var pageTitle = rawPageTitle.replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D\s]+/u, '').trim() || rawPageTitle;
    var isDriverSubPage = _isPureDrv && pathname.toLowerCase().indexOf('dashboard') === -1;
    var topbar = document.createElement('div');
    topbar.className = 'topbar';
    topbar.innerHTML =
        (isDriverSubPage
            ? '<a href="dashboard.html?dtab=today" onclick="if(history.length>1){history.back();return false;}" style="display:inline-flex;align-items:center;gap:4px;min-height:36px;padding:4px 10px;border-radius:9px;border:1.5px solid #cbd5e1;background:#f8fafc;color:#0f172a;font-size:0.84rem;font-weight:700;text-decoration:none;flex-shrink:0;">← กลับ</a>'
            : '<button class="topbar-hamburger" id="topbar-hamburger" aria-label="เมนู">' + PPKIcon('menu') + '</button>') +
        '<div class="topbar-title">' + escapeHtml(pageTitle) + '</div>' +
        '<div class="topbar-user">' +
        (isDriverSubPage
            ? '<a href="dashboard.html?dtab=today" style="display:inline-flex;align-items:center;gap:4px;min-height:36px;padding:4px 10px;border-radius:9px;border:1.5px solid #bae6fd;background:#e0f2fe;color:#0369a1;font-size:0.82rem;font-weight:700;text-decoration:none;">🏠 หน้าแรก</a>'
            : '<a href="profile.html" class="topbar-avatar" title="โปรไฟล์ของฉัน" style="text-decoration:none;">' + escapeHtml(initials) + '</a>') +
        '</div>';

    // Build main-area: topbar + container (existing header + content)
    var mainArea = document.createElement('div');
    mainArea.className = 'main-area';
    mainArea.appendChild(topbar);
    mainArea.appendChild(oldContainer); // moves oldContainer out of body into mainArea

    // Build mobile bottom navigation bar
    var bottomNavWrapper = document.createElement('div');
    bottomNavWrapper.innerHTML = renderMobileBottomNav();
    var bottomNav = bottomNavWrapper.firstElementChild;

    // Insert: sidebar → overlay → mainArea → bottomNav
    body.insertBefore(mainArea, body.firstChild);
    body.insertBefore(overlay, body.firstChild);
    body.insertBefore(sidebar, body.firstChild);
    if (bottomNav) {
        body.appendChild(bottomNav);
        body.classList.add('has-bottom-nav');
    }

    // Move any remaining visible elements (e.g. .footer divs outside .container) into mainArea
    // But keep modal-overlay & mobile-bottom-nav directly under body for proper position:fixed behavior
    Array.from(body.children).forEach(function(el) {
        if (el === sidebar || el === overlay || el === mainArea || el === bottomNav) return;
        if (['SCRIPT','LINK','STYLE','META','NOSCRIPT'].indexOf(el.tagName) !== -1) return;
        if (el.classList && (el.classList.contains('modal-overlay') || el.classList.contains('mobile-bottom-nav'))) return;
        mainArea.appendChild(el);
    });

    // Hamburger & Bottom "เมนู" toggle
    function toggleMobileSidebar() {
        sidebar.classList.toggle('open');
        overlay.classList.toggle('open');
    }
    var hamburger = document.getElementById('topbar-hamburger');
    if (hamburger) hamburger.addEventListener('click', toggleMobileSidebar);
    var moreBtn = document.getElementById('mbn-more-btn');
    if (moreBtn) moreBtn.addEventListener('click', toggleMobileSidebar);

    setActiveMenu();
    if (_isPureDrv) _attachDriverBottomNavAndHighlight();
    renderFloatingQR();
    renderImpersonationBanner();
    renderInAppBrowserBanner();
    updateMobileQueuePendingBadge();
}

function renderInAppBrowserBanner() {
    try {
        var ua = navigator.userAgent || '';
        var isInApp = /FBAN|FBAV|FB_IAB|Messenger|Line\//i.test(ua);
        if (!isInApp) return;
        if (sessionStorage.getItem('ppk_dismiss_inapp_banner') === '1') return;
        if (document.getElementById('ppk-inapp-banner')) return;

        var appName = /Line\//i.test(ua) ? 'LINE' : 'Messenger';
        var banner = document.createElement('div');
        banner.id = 'ppk-inapp-banner';
        banner.className = 'ppk-inapp-banner';
        banner.innerHTML =
            '<div class="ppk-inapp-banner-text">' +
            'กำลังเปิดผ่าน <strong>' + appName + '</strong> — แนะนำแตะ <strong>⋯</strong> มุมขวาบน เลือก <strong>"เปิดในเบราว์เซอร์"</strong> เพื่อใช้งานและพิมพ์เอกสารได้เต็มรูปแบบ' +
            '</div>' +
            '<button type="button" class="ppk-inapp-banner-close" aria-label="ปิดคำแนะนำ">✕</button>';
        banner.querySelector('.ppk-inapp-banner-close').addEventListener('click', function () {
            try { sessionStorage.setItem('ppk_dismiss_inapp_banner', '1'); } catch (_e) {}
            banner.remove();
        });
        var mainArea = document.querySelector('.main-area');
        var topbar = mainArea ? mainArea.querySelector('.topbar') : null;
        if (mainArea && topbar && topbar.nextSibling) {
            mainArea.insertBefore(banner, topbar.nextSibling);
        } else if (mainArea) {
            mainArea.insertBefore(banner, mainArea.firstChild);
        } else {
            document.body.insertBefore(banner, document.body.firstChild);
        }
    } catch (_e) { /* ignore */ }
}

/* ── Mandatory PWA Install Gate (when opened via LINE / Messenger chat) ── */
var _ppkDeferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    _ppkDeferredInstallPrompt = e;
    var btn = document.getElementById('ppk-pwa-install-btn');
    if (btn) {
        btn.style.display = 'flex';
        btn.disabled = false;
    }
});

window.addEventListener('appinstalled', function () {
    _ppkDeferredInstallPrompt = null;
    try { localStorage.setItem('ppk_pwa_installed', '1'); } catch (_e) {}
    var gate = document.getElementById('ppk-install-gate');
    if (gate) {
        gate.innerHTML =
            '<div class="ppk-gate-card">' +
            '<div class="ppk-gate-icon">✅</div>' +
            '<h2 class="ppk-gate-title">ติดตั้งแอปสำเร็จแล้ว!</h2>' +
            '<p class="ppk-gate-desc">กำลังเปิดใช้งาน PPK DriveHub...</p>' +
            '</div>';
        setTimeout(function () {
            gate.remove();
            document.documentElement.style.overflow = '';
            document.body.style.overflow = '';
            // Clean install_required param from URL
            try {
                var u = new URL(window.location.href);
                u.searchParams.delete('install_required');
                u.searchParams.delete('openExternalBrowser');
                window.history.replaceState({}, '', u.toString());
            } catch (_e) {}
        }, 1200);
    }
});

function initMandatoryInstallGate() {
    try {
        var path = (window.location.pathname || '').toLowerCase();
        // Exempt public passenger survey & print sheets
        if (path.indexOf('qr-survey') !== -1 || path.indexOf('print-') !== -1) return;

        var isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
            window.navigator.standalone === true ||
            (document.referrer || '').indexOf('android-app://') !== -1;
        if (isStandalone) return;

        var ua = navigator.userAgent || '';
        var isLine = /Line\//i.test(ua);
        var isMessenger = /FBAN|FBAV|FB_IAB|Messenger|Instagram/i.test(ua);
        var isInAppChat = isLine || isMessenger;
        var isIOS = /iPad|iPhone|iPod/i.test(ua);
        var isAndroid = /Android/i.test(ua);
        var isMobile = isIOS || isAndroid || /Mobile/i.test(ua);

        var params = new URLSearchParams(window.location.search);
        var ref = document.referrer || '';
        var cameFromChat = params.get('install_required') === '1' ||
            params.get('openExternalBrowser') === '1' ||
            /l\.messenger\.com|lm\.facebook\.com|l\.facebook\.com|line\.me/i.test(ref);

        // Only enforce when opened inside LINE/Messenger chat OR redirected out of chat on mobile
        if (!isInAppChat && !(isMobile && cameFromChat)) return;

        function renderGate() {
            if (document.getElementById('ppk-install-gate')) return;
            var gate = document.createElement('div');
            gate.id = 'ppk-install-gate';
            gate.className = 'ppk-install-gate';

            // Build external URL with install_required=1
            var targetUrl = new URL(window.location.href);
            targetUrl.searchParams.set('install_required', '1');
            var cleanExternalUrl = targetUrl.toString();

            var lineExternalUrl = new URL(cleanExternalUrl);
            lineExternalUrl.searchParams.set('openExternalBrowser', '1');

            var html = '<div class="ppk-gate-card">';
            html += '<img src="/icon-192.png" alt="PPK DriveHub" class="ppk-gate-logo" onerror="this.style.display=\'none\'">';

            if (isInAppChat) {
                var appName = isLine ? 'LINE' : 'Messenger';
                html += '<h2 class="ppk-gate-title">กรุณาติดตั้งแอปลงเครื่องก่อนใช้งาน</h2>';
                html += '<p class="ppk-gate-desc">ตรวจพบว่าคุณเปิดลิงก์ผ่านแชท <strong>' + appName + '</strong> ซึ่งไม่รองรับการติดตั้งและใช้งานเต็มรูปแบบ กรุณาเปิดในเบราว์เซอร์เพื่อติดตั้งแอปลงหน้าจอหลักก่อนครับ</p>';

                if (isLine) {
                    html += '<a class="ppk-gate-btn ppk-gate-btn-primary" href="' + lineExternalUrl.toString() + '">🌐 เปิดในเบราว์เซอร์ (Chrome / Safari)</a>';
                    html += '<div class="ppk-gate-steps">' +
                        '<div class="ppk-gate-step"><span>1</span> แตะปุ่มสีน้ำเงินด้านบน (หรือแตะ <strong>⋮ / ⋯</strong> มุมขวาล่าง แล้วเลือก <strong>"เปิดในเบราว์เซอร์เริ่มต้น"</strong>)</div>' +
                        '<div class="ppk-gate-step"><span>2</span> เมื่อเปิดใน Chrome / Safari แล้ว ให้กด <strong>"ติดตั้งแอปลงเครื่อง"</strong></div>' +
                        '</div>';
                } else if (isAndroid) {
                    var intentUrl = 'intent://' + targetUrl.host + targetUrl.pathname + targetUrl.search + '#Intent;scheme=https;package=com.android.chrome;end';
                    html += '<a class="ppk-gate-btn ppk-gate-btn-primary" href="' + intentUrl + '">🌐 เปิดใน Chrome เพื่อติดตั้งแอป</a>';
                    html += '<button type="button" class="ppk-gate-btn ppk-gate-btn-secondary" id="ppk-gate-copy-btn">📋 คัดลอกลิงก์ไปเปิดใน Chrome</button>';
                    html += '<div class="ppk-gate-steps">' +
                        '<div class="ppk-gate-step"><span>1</span> แตะปุ่ม <strong>"เปิดใน Chrome"</strong> ด้านบน หรือแตะ <strong>⋯</strong> มุมขวาบน → <strong>"เปิดในเบราว์เซอร์ภายนอก"</strong></div>' +
                        '<div class="ppk-gate-step"><span>2</span> เมื่อเปิดใน Chrome แล้ว ให้กด <strong>"ติดตั้งแอปลงเครื่อง"</strong></div>' +
                        '</div>';
                } else {
                    html += '<button type="button" class="ppk-gate-btn ppk-gate-btn-primary" id="ppk-gate-copy-btn">📋 คัดลอกลิงก์เพื่อเปิดใน Safari</button>';
                    html += '<div class="ppk-gate-steps">' +
                        '<div class="ppk-gate-step"><span>1</span> แตะปุ่ม <strong>⋯</strong> มุมขวาบน แล้วเลือก <strong>"เปิดในเบราว์เซอร์ภายนอก"</strong> (Safari)</div>' +
                        '<div class="ppk-gate-step"><span>2</span> เมื่อเปิดใน Safari แล้ว ให้แตะ <strong>แชร์ (⎋)</strong> → <strong>"เพิ่มไปยังหน้าจอโฮม"</strong></div>' +
                        '</div>';
                }
            } else {
                // Opened in Chrome / Safari after coming from chat -> force PWA installation
                html += '<h2 class="ppk-gate-title">ติดตั้งแอป PPK DriveHub ลงเครื่อง</h2>';
                html += '<p class="ppk-gate-desc">กรุณาติดตั้งแอปลงบนหน้าจอหลักก่อนเข้าใช้งาน เพื่อความรวดเร็ว ใช้งานได้เต็มหน้าจอ และอัปเดตเวอร์ชันใหม่อัตโนมัติ</p>';

                if (isIOS) {
                    html += '<div class="ppk-gate-steps">' +
                        '<div class="ppk-gate-step"><span>1</span> แตะปุ่ม <strong>แชร์ (⎋)</strong> ที่แถบด้านล่างของ Safari</div>' +
                        '<div class="ppk-gate-step"><span>2</span> เลื่อนลงแล้วเลือก <strong>"เพิ่มไปยังหน้าจอโฮม"</strong> (Add to Home Screen)</div>' +
                        '<div class="ppk-gate-step"><span>3</span> แตะ <strong>"เพิ่ม"</strong> มุมขวาบน แล้วเปิดใช้งานจากไอคอน <strong>PPK DriveHub</strong> บนหน้าจอหลัก</div>' +
                        '</div>';
                } else {
                    html += '<button type="button" class="ppk-gate-btn ppk-gate-btn-primary" id="ppk-pwa-install-btn" style="display:' + (_ppkDeferredInstallPrompt ? 'flex' : 'none') + '">⬇️ ติดตั้งแอปลงเครื่องทันที</button>';
                    html += '<div class="ppk-gate-steps">' +
                        '<div class="ppk-gate-step"><span>1</span> แตะปุ่ม <strong>"ติดตั้งแอปลงเครื่องทันที"</strong> ด้านบน (หากไม่ขึ้น ให้แตะ <strong>⋮</strong> มุมขวาบนของ Chrome)</div>' +
                        '<div class="ppk-gate-step"><span>2</span> เลือก <strong>"ติดตั้งแอป"</strong> หรือ <strong>"เพิ่มลงในหน้าจอหลัก"</strong></div>' +
                        '<div class="ppk-gate-step"><span>3</span> เปิดใช้งานจากไอคอน <strong>PPK DriveHub</strong> บนหน้าจอหลักของโทรศัพท์</div>' +
                        '</div>';
                }
                html += '<div class="ppk-gate-note">💡 หากคุณติดตั้งแอปไว้ในเครื่องแล้ว กรุณาปิดหน้านี้แล้วเปิดจากไอคอน <strong>PPK DriveHub</strong> บนหน้าจอหลักได้เลย</div>';
            }

            html += '</div>';
            gate.innerHTML = html;

            document.documentElement.style.overflow = 'hidden';
            document.body.style.overflow = 'hidden';
            document.body.appendChild(gate);

            var copyBtn = document.getElementById('ppk-gate-copy-btn');
            if (copyBtn) {
                copyBtn.addEventListener('click', function () {
                    var done = function () {
                        copyBtn.textContent = '✅ คัดลอกลิงก์แล้ว! นำไปวางใน Chrome/Safari ได้เลย';
                    };
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(cleanExternalUrl).then(done).catch(function () {
                            window.prompt('คัดลอกลิงก์นี้ไปเปิดใน Chrome/Safari:', cleanExternalUrl);
                        });
                    } else {
                        window.prompt('คัดลอกลิงก์นี้ไปเปิดใน Chrome/Safari:', cleanExternalUrl);
                    }
                });
            }

            var installBtn = document.getElementById('ppk-pwa-install-btn');
            if (installBtn) {
                installBtn.addEventListener('click', function () {
                    if (!_ppkDeferredInstallPrompt) return;
                    installBtn.disabled = true;
                    _ppkDeferredInstallPrompt.prompt();
                    _ppkDeferredInstallPrompt.userChoice.then(function (choice) {
                        if (choice && choice.outcome !== 'accepted') {
                            installBtn.disabled = false;
                        }
                        _ppkDeferredInstallPrompt = null;
                    }).catch(function () {
                        installBtn.disabled = false;
                    });
                });
            }
        }

        if (document.body) renderGate();
        else document.addEventListener('DOMContentLoaded', renderGate);
    } catch (_e) { /* ignore */ }
}
initMandatoryInstallGate();

function updateMobileQueuePendingBadge() {
    try {
        var bottomNav = document.getElementById('mobile-bottom-nav');
        if (!bottomNav) return;
        var queueItem = bottomNav.querySelector('.mbn-item[data-page*="queue"]');
        if (!queueItem) return;
        var canDispatch = hasModulePermission('queue', 'create') || hasModulePermission('queue', 'edit') || hasPermission(['admin', 'super_admin']);
        if (!canDispatch) return;

        function applyBadge(count) {
            var existing = queueItem.querySelector('.mbn-badge');
            if (count > 0) {
                if (!existing) {
                    existing = document.createElement('span');
                    existing.className = 'mbn-badge';
                    queueItem.appendChild(existing);
                }
                existing.textContent = count > 99 ? '99+' : String(count);
            } else if (existing) {
                existing.remove();
            }
        }

        var cacheKey = 'ppk_pending_vr_count';
        var cachedRaw = sessionStorage.getItem(cacheKey);
        if (cachedRaw) {
            try {
                var parsed = JSON.parse(cachedRaw);
                if (parsed && (Date.now() - parsed.ts) < 60000) {
                    applyBadge(parsed.count || 0);
                    return;
                }
            } catch (_e) {}
        }

        if (typeof apiCall === 'function') {
            apiCall('getVehicleRequests', { status: 'pending' }).then(function (res) {
                var count = (res && res.success && Array.isArray(res.data)) ? res.data.length : 0;
                applyBadge(count);
                try { sessionStorage.setItem(cacheKey, JSON.stringify({ count: count, ts: Date.now() })); } catch (_e) {}
            }).catch(function () {});
        }
    } catch (_e) { /* ignore */ }
}

function renderImpersonationBanner() {
    if (typeof API === 'undefined' || !API.isImpersonating()) return;
    var user = getCurrentUser();
    if (!user) return;

    var roleLabel = { super_admin: 'ผู้ดูแลสูงสุด', admin: 'ผู้ดูแลระบบ', manager: 'ผู้จัดการ', vehicle: 'หัวหน้างานยานพาหนะ', driver: 'พนักงานขับรถ', staff: 'เจ้าหน้าที่', requester: 'ผู้ขอใช้รถ' };
    var name = user.full_name || user.display_name || user.username || '';
    var role = roleLabel[user.role] || user.role || '';

    var banner = document.createElement('div');
    banner.className = 'impersonate-banner';

    var impText = document.createElement('div');
    impText.className = 'imp-text';
    impText.textContent = '👁️ กำลังดูมุมมองของ ';
    var strong = document.createElement('strong');
    strong.textContent = name;
    impText.appendChild(strong);
    var badge = document.createElement('span');
    badge.className = 'imp-badge';
    badge.textContent = role;
    impText.appendChild(document.createTextNode(' '));
    impText.appendChild(badge);

    var stopBtn = document.createElement('button');
    stopBtn.className = 'imp-stop-btn';
    stopBtn.textContent = '⬅️ กลับเป็นแอดมิน';
    stopBtn.onclick = stopImpersonateMode;

    banner.appendChild(impText);
    banner.appendChild(stopBtn);

    // Insert banner at top of main-area (after topbar)
    var mainArea = document.querySelector('.main-area');
    if (mainArea) {
        var topbar = mainArea.querySelector('.topbar');
        if (topbar && topbar.nextSibling) {
            mainArea.insertBefore(banner, topbar.nextSibling);
        } else {
            mainArea.insertBefore(banner, mainArea.firstChild);
        }
    }
}

function stopImpersonateMode() {
    if (typeof API === 'undefined') return;
    // If this was a real backend impersonation, clean up session
    if (!localStorage.getItem('ppk_role_preview')) {
        apiCall('stopImpersonate', {}).catch(function() {});
    }
    // Remove role preview flag
    localStorage.removeItem('ppk_role_preview');
    // Restore original admin token/user
    API.stopImpersonate();
    window.location.href = 'dashboard.html';
}

function previewRole(role) {
    if (typeof API === 'undefined') return;
    // Client-side role preview — no backend needed
    var currentUser = API.getUser();
    if (!currentUser) return;

    // Save original credentials (same keys as impersonation)
    if (!API.isImpersonating()) {
        localStorage.setItem('ppk_orig_token', API.getToken());
        localStorage.setItem('ppk_orig_user', JSON.stringify(currentUser));
    }

    // Create preview user with target role + empty permissions
    var previewUser = JSON.parse(JSON.stringify(currentUser));
    previewUser.role = (role === 'requester') ? 'staff' : role;
    previewUser.permissions = {};
    previewUser.is_impersonated = true;
    API.setUser(previewUser);

    // Flag so we know it's a client-side preview (not real impersonation)
    localStorage.setItem('ppk_role_preview', '1');

    window.location.href = 'dashboard.html';
}

function renderFloatingQR() {
    // Removed — QR scan accessible via sidebar menu
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderNav);
else renderNav();

/* ── PWA: register service worker + inject manifest + Auto-Update system ── */
(function () {
    var _swReg = null;
    var _reloading = false;

    function showUpdateToast(msg) {
        try {
            var toast = document.getElementById('ppk-update-toast');
            if (!toast) {
                toast = document.createElement('div');
                toast.id = 'ppk-update-toast';
                toast.className = 'ppk-update-toast';
                if (document.body) document.body.appendChild(toast);
            }
            if (toast) toast.textContent = msg;
        } catch (_e) { /* ignore */ }
    }

    // Clean temporary cache-busting query param (_v) after hard refresh
    try {
        var curUrl = new URL(window.location.href);
        if (curUrl.searchParams.has('_v')) {
            curUrl.searchParams.delete('_v');
            window.history.replaceState({}, '', curUrl.toString());
        }
    } catch (_e) {}

    function hardReloadWithVersion(newVersion) {
        try {
            var nextUrl = new URL(window.location.href);
            nextUrl.searchParams.set('_v', newVersion || String(Date.now()));
            window.location.replace(nextUrl.toString());
        } catch (_e) {
            window.location.reload();
        }
    }

    function applyAutoUpdate(newVersion) {
        if (_reloading) return;
        try {
            if (newVersion && sessionStorage.getItem('ppk_updating_to') === newVersion) return;
            if (newVersion) sessionStorage.setItem('ppk_updating_to', newVersion);
        } catch (_e) {}
        _reloading = true;
        showUpdateToast('พบอัปเดตเวอร์ชันใหม่ กำลังล้างแคชและอัปเดตอัตโนมัติ...');

        var finish = function () {
            try {
                if (newVersion) localStorage.setItem('ppk_app_version', newVersion);
            } catch (_e) {}
            setTimeout(function () {
                hardReloadWithVersion(newVersion);
            }, 600);
        };

        if (navigator.serviceWorker && navigator.serviceWorker.controller) {
            try { navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHES' }); } catch (_e) {}
        }

        if ('caches' in window) {
            caches.keys().then(function (names) {
                return Promise.all(names.map(function (n) { return caches.delete(n); }));
            }).then(finish).catch(finish);
        } else {
            finish();
        }
    }

    function checkVersionAndUpdate() {
        if (!navigator.onLine) return;
        if (_swReg && typeof _swReg.update === 'function') {
            _swReg.update().catch(function () {});
        }
        fetch('/version.json?t=' + Date.now(), { cache: 'no-store' })
            .then(function (resp) { return resp.ok ? resp.json() : null; })
            .then(function (data) {
                if (!data || !data.version) return;
                var saved = null;
                try { saved = localStorage.getItem('ppk_app_version'); } catch (_e) {}
                if (!saved) {
                    try { localStorage.setItem('ppk_app_version', data.version); } catch (_e) {}
                } else if (saved !== data.version) {
                    applyAutoUpdate(data.version);
                }
            })
            .catch(function () {});
    }

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(function (reg) {
            _swReg = reg;
            navigator.serviceWorker.addEventListener('controllerchange', function () {
                if (_reloading) return;
                _reloading = true;
                showUpdateToast('อัปเดตเวอร์ชันใหม่เรียบร้อย กำลังรีเฟรช...');
                setTimeout(function () { hardReloadWithVersion(String(Date.now())); }, 500);
            });
            if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            reg.addEventListener('updatefound', function () {
                var nw = reg.installing;
                if (!nw) return;
                nw.addEventListener('statechange', function () {
                    if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                        nw.postMessage({ type: 'SKIP_WAITING' });
                    }
                });
            });
        }).catch(function (e) { console.warn('SW registration failed', e); });
    }

    // Check for updates automatically: on load, every 3 mins, when returning from background/bfcache, and on reconnect
    setTimeout(checkVersionAndUpdate, 1200);
    setInterval(checkVersionAndUpdate, 3 * 60 * 1000);
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') checkVersionAndUpdate();
    });
    window.addEventListener('pageshow', function (e) {
        if (e.persisted) checkVersionAndUpdate();
    });
    window.addEventListener('online', checkVersionAndUpdate);

    if (!document.querySelector('link[rel="manifest"]')) { var l = document.createElement('link'); l.rel = 'manifest'; l.href = '/manifest.json'; document.head.appendChild(l); }
    if (!document.querySelector('meta[name="theme-color"]')) { var m = document.createElement('meta'); m.name = 'theme-color'; m.content = '#0369A1'; document.head.appendChild(m); }
})();

/* ── Wrap & Enhance all <table> elements for Mobile Cards / Sticky Scroll ── */
var _tableObserverPaused = false;
var _tableEnhanceTimer = null;

function wrapTablesForMobile() {
    _tableObserverPaused = true;
    try {
        document.querySelectorAll('table').forEach(function (tbl) {
            if (tbl.closest('.fc, .calendar-grid, .print-sheet, .no-table-wrap') || tbl.classList.contains('calendar-table') || tbl.classList.contains('items-table')) return;
            if (!tbl.closest('.table-wrap, .table-container, .repairs-table-wrap, .vehicles-table-wrap, .table-responsive')) {
                var wrap = document.createElement('div');
                wrap.className = 'table-wrap';
                if (tbl.parentNode) {
                    tbl.parentNode.insertBefore(wrap, tbl);
                    wrap.appendChild(tbl);
                }
            }

            if (tbl.classList.contains('no-mobile-cards')) return;
            var theadRows = tbl.querySelectorAll('thead tr');
            if (theadRows.length > 1) {
                tbl.classList.add('ppk-sticky-table');
                return;
            }
            if (theadRows.length === 1) {
                var headers = Array.from(theadRows[0].querySelectorAll('th')).map(function (th) {
                    return (th.textContent || '').replace(/\s+/g, ' ').trim();
                });
                if (headers.length >= 4) {
                    tbl.classList.add('ppk-mobile-cards');
                    tbl.querySelectorAll('tbody tr').forEach(function (tr) {
                        var cells = tr.querySelectorAll('td');
                        if (cells.length === 1 && cells[0].hasAttribute('colspan')) {
                            tr.classList.add('ppk-full-row');
                            return;
                        }
                        cells.forEach(function (td, idx) {
                            var lbl = headers[idx] || '';
                            if (td.getAttribute('data-label') !== lbl) {
                                td.setAttribute('data-label', lbl);
                            }
                            if (/^(จัดการ|การดำเนินการ|คำสั่ง|แอคชัน|Actions?)$/i.test(lbl) || (idx === cells.length - 1 && td.querySelector('button, .btn, a.btn'))) {
                                td.classList.add('ppk-actions-cell');
                            }
                        });
                    });
                }
            }
        });
    } catch (e) {}
    setTimeout(function () { _tableObserverPaused = false; }, 50);
}

function _initMobileTableObserver() {
    wrapTablesForMobile();
    if (typeof MutationObserver === 'undefined' || !document.body) return;
    var obs = new MutationObserver(function () {
        if (_tableObserverPaused) return;
        if (_tableEnhanceTimer) clearTimeout(_tableEnhanceTimer);
        _tableEnhanceTimer = setTimeout(wrapTablesForMobile, 150);
    });
    obs.observe(document.body, { childList: true, subtree: true });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _initMobileTableObserver);
else _initMobileTableObserver();

// Global Escape key handler to close open modals & mobile sidebar
document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var openSidebar = document.querySelector('.sidebar.open');
    var openOverlay = document.querySelector('.sidebar-overlay.open');
    if (openSidebar) openSidebar.classList.remove('open');
    if (openOverlay) openOverlay.classList.remove('open');
    document.querySelectorAll('.modal-overlay.show, .modal-overlay.active').forEach(function (m) {
        var closeBtn = m.querySelector('.modal-close, [onclick*="close"], [onclick*="Close"]');
        if (closeBtn) closeBtn.click();
        else {
            m.classList.remove('show', 'active');
            m.style.display = 'none';
        }
    });
});


function handleError(error, context) {
    try {
        console.error('Error in ' + (context || 'unknown') + ':', error);
        var def = 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
        function isThai(s) { return s && /[\u0E00-\u0E7F]/.test(s); }
        if (typeof error === 'string') return isThai(error) ? error : def;
        var msg = (error && error.message) ? error.message : '';
        if (isThai(msg)) return msg;
        var map = {
            'Authentication required': 'กรุณาล็อกอินก่อนใช้งาน',
            'Unauthorized': 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่',
            'Forbidden': 'คุณไม่มีสิทธิ์ดำเนินการนี้',
            'Not Found': 'ไม่พบข้อมูลที่ต้องการ',
            'Failed to fetch': 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต',
            'NetworkError when attempting to fetch resource.': 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต',
            'Invalid credentials': 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
        };
        return map[msg] || def;
    } catch (e) { return 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'; }
}

function getUserMessage(m) {
    if (!m) return 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
    if (/[\u0E00-\u0E7F]/.test(m)) return m;
    return handleError(m, 'getUserMessage');
}

function showLoading(elementId) {
    var el = document.getElementById(elementId);
    if (el) {
        el.style.display = 'block';
        el.innerHTML = '<div class="loading"><div class="spinner"></div><p style="margin-top:8px;color:var(--color-text-muted);">กำลังโหลด...</p></div>';
    }
}

function hideLoading(elementId) {
    var el = document.getElementById(elementId);
    if (el) el.style.display = 'none';
}

function showAlert(message, type, duration) {
    type = type || 'info';
    duration = duration || 3200;
    var colors = { error: '#b91c1c', success: '#047857', warning: '#92400e', info: '#3730a3' };
    var div = document.createElement('div');
    div.setAttribute('role', 'status');
    div.setAttribute('aria-live', 'polite');
    var isMobile = typeof window !== 'undefined' && window.innerWidth <= 600;
    div.style.cssText = isMobile
        ? 'position:fixed;top:12px;left:12px;right:12px;padding:13px 16px;background:' + (colors[type] || colors.info) + ';color:#ffffff;border-radius:12px;box-shadow:0 8px 24px rgba(15,23,42,.24);z-index:2000;font-size:.92rem;font-weight:500;opacity:0;transform:translateY(-16px);transition:opacity .22s ease, transform .22s ease;'
        : 'position:fixed;top:20px;right:20px;padding:14px 20px;background:' + (colors[type] || colors.info) + ';color:#ffffff;border-radius:10px;box-shadow:0 8px 24px rgba(15,23,42,.22);z-index:2000;max-width:400px;font-size:.95rem;font-weight:500;opacity:0;transform:translateX(100%);transition:opacity .25s ease, transform .25s ease;';
    div.textContent = message;
    document.body.appendChild(div);
    setTimeout(function () { div.style.opacity = '1'; div.style.transform = 'translate(0,0)'; }, 10);
    setTimeout(function () {
        div.style.opacity = '0'; div.style.transform = isMobile ? 'translateY(-16px)' : 'translateX(100%)';
        setTimeout(function () { if (div.parentNode) div.parentNode.removeChild(div); }, 300);
    }, duration);
}

function showConfirm(message, onConfirm, onCancel) {
    var c = confirm(message);
    if (c && onConfirm) onConfirm();
    else if (!c && onCancel) onCancel();
    return c;
}


function formatDateThai(dateString) {
    if (!dateString) return '-';
    try {
        var s = String(dateString).substring(0, 10);
        var d = new Date(s + 'T00:00:00');
        if (isNaN(d.getTime())) return String(dateString);
        var months = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
        return d.getDate() + ' ' + months[d.getMonth()] + ' ' + (d.getFullYear() + 543);
    } catch (e) { return String(dateString); }
}

function formatDateTimeThai(dateTimeString) {
    if (!dateTimeString) return '-';
    try {
        var d = new Date(dateTimeString);
        if (isNaN(d.getTime())) return String(dateTimeString);
        var months = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
        var pad = function(n) { return n < 10 ? '0' + n : '' + n; };
        return d.getDate() + ' ' + months[d.getMonth()] + ' ' + (d.getFullYear() + 543) +
            ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' น.';
    } catch (e) { return String(dateTimeString); }
}

// ===== Audit Meta Display: บันทึกโดย/แก้ไขโดย =====
function _formatAuditTime(ts) {
    if (!ts) return '';
    try {
        var d = new Date(ts);
        if (isNaN(d.getTime())) return ts;
        var months = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
        var pad = function(n) { return n < 10 ? '0' + n : '' + n; };
        return d.getDate() + ' ' + months[d.getMonth()] + ' ' + (d.getFullYear() + 543) +
            ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    } catch (e) { return ts; }
}

function _displayCreator(name) {
    if (!name || name === '-') return 'ไม่ระบุ';
    if (name === 'qr' || name === 'QR') return 'ผ่าน QR (ไม่ระบุตัวตน)';
    return name;
}

// แสดง "บันทึกโดย ... / แก้ไขล่าสุด ..." สำหรับ row ที่มี created_by_name, created_at, updated_by_name, updated_at
function renderAuditMeta(row) {
    if (!row) return '';
    var created = escapeHtml(_displayCreator(row.created_by_name));
    var createdAt = escapeHtml(_formatAuditTime(row.created_at));
    var html = '<small style="color:#475569;display:block;margin-top:4px">' +
        '📝 บันทึกโดย: <b>' + created + '</b>' +
        (createdAt ? ' <span style="color:#64748b">(' + createdAt + ')</span>' : '') +
        '</small>';
    if (row.updated_by_name && row.updated_at && row.updated_at !== row.created_at) {
        html += '<small style="color:#b45309;display:block">' +
            '✏️ แก้ไขล่าสุด: <b>' + escapeHtml(_displayCreator(row.updated_by_name)) + '</b>' +
            ' <span style="color:#64748b">(' + escapeHtml(_formatAuditTime(row.updated_at)) + ')</span>' +
            '</small>';
    }
    return html;
}

// แบบสั้นบรรทัดเดียว สำหรับใส่ในตาราง
function renderAuditMetaInline(row) {
    if (!row) return '-';
    var created = escapeHtml(_displayCreator(row.created_by_name));
    var s = '<small>' + created;
    if (row.updated_by_name && row.updated_at && row.updated_at !== row.created_at) {
        s += ' <span style="color:#b45309">/ แก้: ' + escapeHtml(_displayCreator(row.updated_by_name)) + '</span>';
    }
    s += '</small>';
    return s;
}

if (typeof window !== 'undefined') {
    window.renderAuditMeta = renderAuditMeta;
    window.renderAuditMetaInline = renderAuditMetaInline;
}

function formatCurrency(amount) {
    if (!amount && amount !== 0) return '0.00';
    return parseFloat(amount).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function validateEmail(email) {
    return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validateDateRange(date, minDate, maxDate) {
    if (!date) return { valid: false, message: 'กรุณาเลือกวันที่' };
    var d = new Date(date + 'T00:00:00');
    if (minDate && d < new Date(minDate + 'T00:00:00')) return { valid: false, message: 'วันที่ต้องไม่น้อยกว่า ' + formatDateThai(minDate) };
    if (maxDate && d > new Date(maxDate + 'T00:00:00')) return { valid: false, message: 'วันที่ต้องไม่มากกว่า ' + formatDateThai(maxDate) };
    return { valid: true };
}

function validateFileUpload(file, maxSizeMB, allowedTypes) {
    maxSizeMB = maxSizeMB || 10;
    allowedTypes = allowedTypes || ['image/jpeg', 'image/png', 'image/jpg', 'application/pdf'];
    if (!file) return { valid: false, message: 'กรุณาเลือกไฟล์' };
    if (file.size > maxSizeMB * 1024 * 1024) return { valid: false, message: 'ขนาดไฟล์ต้องไม่เกิน ' + maxSizeMB + ' MB' };
    if (allowedTypes.indexOf(file.type) === -1) return { valid: false, message: 'ประเภทไฟล์ไม่ถูกต้อง' };
    return { valid: true };
}


function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onload = function (e) {
            var b64 = e.target.result.split(',')[1];
            resolve({ base64: b64, mime: file.type });
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}


function initLoadingSpinnerStyle() {
    if (!document.getElementById('loading-spinner-style')) {
        var s = document.createElement('style');
        s.id = 'loading-spinner-style';
        s.textContent = '@keyframes spin{0%{transform:rotate(0deg)}100%{transform:rotate(360deg)}}';
        document.head && document.head.appendChild(s);
    }
}
initLoadingSpinnerStyle();

var THAI_MONTHS_FULL = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
var THAI_MONTHS_SHORT = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
var THAI_WEEKDAYS_SHORT = ['อา','จ','อ','พ','พฤ','ศ','ส'];
var THAI_WEEKDAYS_LONG = ['อาทิตย์','จันทร์','อังคาร','พุธ','พฤหัสบดี','ศุกร์','เสาร์'];

function getThaiLocale() {
    return {
        weekdays: { shorthand: THAI_WEEKDAYS_SHORT, longhand: THAI_WEEKDAYS_LONG },
        months: { shorthand: THAI_MONTHS_SHORT, longhand: THAI_MONTHS_FULL },
        firstDayOfWeek: 0,
        rangeSeparator: ' ถึง ',
        weekAbbreviation: 'สัปดาห์',
        scrollTitle: 'เลื่อนเพื่อเปลี่ยน',
        toggleTitle: 'คลิกเพื่อสลับ'
    };
}

// Update flatpickr year input to show BE year (year + 543)
function _patchBEYear(fpInstance) {
    if (!fpInstance || !fpInstance.calendarContainer) return;
    var yearEls = fpInstance.calendarContainer.querySelectorAll('.cur-year');
    yearEls.forEach(function (el) {
        var ce = parseInt(el.value, 10);
        if (!isNaN(ce) && ce < 2500) {
            el.value = ce + 543;
            el.setAttribute('data-ce-year', ce);
            // Disable arrow inputs to avoid corruption (BE display is read-only)
        }
    });
}

function initThaiDatePicker(selector, options) {
    if (typeof flatpickr === 'undefined') return null;
    var userOpts = Object.assign({}, options || {});
    function _mergeHook(baseFn, userFn) {
        if (!userFn) return baseFn;
        var fns = [baseFn];
        if (Array.isArray(userFn)) fns = fns.concat(userFn);
        else if (typeof userFn === 'function') fns.push(userFn);
        return fns;
    }
    var baseOpts = {
        dateFormat: 'Y-m-d',
        allowInput: false,
        altInput: true,
        altFormat: 'j F Y',
        locale: getThaiLocale(),
        formatDate: function(date, format) {
            if (format === 'Y-m-d') {
                var y = date.getFullYear(), m = date.getMonth()+1, d = date.getDate();
                return y + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d;
            }
            // any other format (altFormat) → full Thai date with BE year
            return date.getDate() + ' ' + THAI_MONTHS_FULL[date.getMonth()] + ' ' + (date.getFullYear() + 543);
        },
        parseDate: function(dateStr, format) {
            if (!dateStr) return null;
            var iso = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
            if (iso) return new Date(parseInt(iso[1]), parseInt(iso[2])-1, parseInt(iso[3]));
            var parts = dateStr.trim().split(/\s+/);
            if (parts.length === 3) {
                var day = parseInt(parts[0]);
                var month = THAI_MONTHS_FULL.indexOf(parts[1]);
                if (month < 0) month = THAI_MONTHS_SHORT.indexOf(parts[1]);
                var yr = parseInt(parts[2]);
                if (!isNaN(yr) && yr > 2400) yr -= 543;
                if (!isNaN(day) && month >= 0 && !isNaN(yr)) return new Date(yr, month, day);
            }
            return null;
        }
    };
    var merged = Object.assign(baseOpts, userOpts);
    merged.onReady = _mergeHook(function(selDates, dStr, inst) { _patchBEYear(inst); _attachScrollClose(inst); }, userOpts.onReady);
    merged.onMonthChange = _mergeHook(function(selDates, dStr, inst) { _patchBEYear(inst); }, userOpts.onMonthChange);
    merged.onYearChange = _mergeHook(function(selDates, dStr, inst) { _patchBEYear(inst); }, userOpts.onYearChange);
    merged.onOpen = _mergeHook(function(selDates, dStr, inst) { _patchBEYear(inst); _attachScrollClose(inst); }, userOpts.onOpen);
    return flatpickr(selector, merged);
}

function _ensureTimePickerStyles() {
    if (document.getElementById('ppk-timepicker-styles')) return;
    var style = document.createElement('style');
    style.id = 'ppk-timepicker-styles';
    style.textContent = [
        '.ppk-tp-popover{position:fixed;z-index:99999;width:252px;max-width:calc(100vw - 16px);background:#fff;border:1px solid var(--color-border,#dbe3ec);border-radius:14px;box-shadow:0 14px 36px rgba(15,23,42,.18);padding:12px;font-family:inherit;color:var(--color-text,#0f172a);user-select:none;box-sizing:border-box;}',
        '.ppk-tp-popover *{box-sizing:border-box;}',
        '.ppk-tp-section-label{font-size:0.78rem;font-weight:700;color:var(--color-text-muted,#475569);margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;}',
        '.ppk-tp-stepper{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;}',
        '.ppk-tp-col{display:flex;flex-direction:column;align-items:center;gap:6px;}',
        '.ppk-tp-col-title{text-align:center;font-size:0.74rem;font-weight:700;color:var(--color-text-muted,#64748b);}',
        '.ppk-tp-step-btn{width:100%;height:38px;border:1.5px solid var(--color-border,#cbd5e1);border-radius:10px;background:#f8fafc;color:#0f172a;font-family:inherit;font-size:1.2rem;font-weight:800;cursor:pointer;line-height:1;}',
        '.ppk-tp-step-btn:active{background:#e0f2fe;border-color:#0284c7;color:#0369a1;}',
        '.ppk-tp-select{width:100%;height:46px;border:2px solid var(--color-primary,#0284c7);border-radius:10px;background:#f0f9ff;color:#0369a1;font-family:inherit;font-size:1.35rem;font-weight:800;text-align:center;text-align-last:center;cursor:pointer;padding:0 4px;}',
        '.ppk-tp-colon{font-size:1.6rem;font-weight:800;color:#64748b;padding-top:18px;}',
        '.ppk-tp-footer{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:12px;padding-top:10px;border-top:1px solid var(--color-border-light,#f1f5f9);}',
        '.ppk-tp-btn{height:36px;padding:0 12px;border-radius:9px;border:1px solid var(--color-border,#cbd5e1);background:#fff;color:var(--color-text,#334155);font-family:inherit;font-size:0.82rem;font-weight:700;cursor:pointer;}',
        '.ppk-tp-btn:hover{background:#f1f5f9;}',
        '.ppk-tp-btn-primary{background:var(--color-primary,#0284c7);border-color:var(--color-primary,#0284c7);color:#fff;padding:0 18px;}',
        '.ppk-tp-btn-primary:hover{filter:brightness(.95);background:var(--color-primary,#0284c7);}'
    ].join('');
    document.head.appendChild(style);
}

function _normalizeTimeValue(val) {
    if (!val && val !== 0) return '';
    if (val instanceof Date && !isNaN(val.getTime())) {
        var dh = val.getHours(), dm = val.getMinutes();
        return (dh < 10 ? '0' : '') + dh + ':' + (dm < 10 ? '0' : '') + dm;
    }
    var s = String(val).trim();
    if (!s) return '';
    var m = s.match(/^(\d{1,2})\s*[:.]\s*(\d{1,2})/);
    if (m) {
        var h = parseInt(m[1], 10), mn = parseInt(m[2], 10);
        if (h >= 0 && h <= 23 && mn >= 0 && mn <= 59) {
            return (h < 10 ? '0' : '') + h + ':' + (mn < 10 ? '0' : '') + mn;
        }
        return '';
    }
    var digits = s.replace(/\D/g, '');
    if (digits.length === 3 || digits.length === 4) {
        var hh = parseInt(digits.length === 3 ? digits.slice(0, 1) : digits.slice(0, 2), 10);
        var mm = parseInt(digits.slice(-2), 10);
        if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
            return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
        }
    }
    return '';
}

var _activeTimePickerInst = null;

function initThaiTimePicker(selector, options) {
    var els = [];
    if (typeof selector === 'string') {
        els = Array.prototype.slice.call(document.querySelectorAll(selector));
    } else if (selector && selector.nodeType === 1) {
        els = [selector];
    } else if (selector && selector.length) {
        els = Array.prototype.slice.call(selector);
    }
    if (!els.length) return null;
    _ensureTimePickerStyles();
    var opts = options || {};
    var instances = els.map(function (el) {
        if (el._flatpickr && el._flatpickr._isPpkTimePicker) return el._flatpickr;
        if (el._flatpickr && typeof el._flatpickr.destroy === 'function') {
            try { el._flatpickr.destroy(); } catch (e) {}
        }
        var origVal = _normalizeTimeValue(el.value || opts.defaultDate || '');
        if (el.getAttribute('type') === 'time') {
            el.setAttribute('data-orig-type', 'time');
            try { el.type = 'text'; } catch (e) {}
        }
        el.setAttribute('inputmode', 'numeric');
        el.setAttribute('autocomplete', 'off');
        el.setAttribute('maxlength', '5');
        if (!el.getAttribute('placeholder')) el.setAttribute('placeholder', 'เช่น 08:30');
        if (origVal) el.value = origVal;

        var nowD = new Date();
        var defNow = (nowD.getHours() < 10 ? '0' : '') + nowD.getHours() + ':' + (nowD.getMinutes() < 10 ? '0' : '') + nowD.getMinutes();
        var popover = null;
        var isOpen = false;
        var curH = origVal ? origVal.slice(0, 2) : defNow.slice(0, 2);
        var curM = origVal ? origVal.slice(3, 5) : defNow.slice(3, 5);

        function syncPartsFromInput() {
            var norm = _normalizeTimeValue(el.value);
            if (norm) {
                curH = norm.slice(0, 2);
                curM = norm.slice(3, 5);
            } else {
                var nd = new Date();
                curH = (nd.getHours() < 10 ? '0' : '') + nd.getHours();
                curM = (nd.getMinutes() < 10 ? '0' : '') + nd.getMinutes();
            }
        }

        function applyValue(hhmm, triggerChange) {
            var norm = _normalizeTimeValue(hhmm);
            el.value = norm;
            if (norm) {
                curH = norm.slice(0, 2);
                curM = norm.slice(3, 5);
            }
            updateActiveButtons();
            if (triggerChange) {
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
                if (typeof opts.onChange === 'function') {
                    try { opts.onChange([], norm, inst); } catch (e) {}
                }
            }
        }

        function updateActiveButtons() {
            if (!popover) return;
            var hSel = popover.querySelector('[data-role="h-sel"]');
            var mSel = popover.querySelector('[data-role="m-sel"]');
            if (hSel) hSel.value = curH;
            if (mSel) mSel.value = curM;
        }

        function positionPopover() {
            if (!popover) return;
            var rect = el.getBoundingClientRect();
            var popW = popover.offsetWidth || 252;
            var popH = popover.offsetHeight || 220;
            var left = rect.left;
            if (left + popW > window.innerWidth - 8) left = window.innerWidth - popW - 8;
            if (left < 8) left = 8;
            var top = rect.bottom + 6;
            if (top + popH > window.innerHeight - 8 && rect.top - popH - 6 > 8) {
                top = rect.top - popH - 6;
            } else if (top + popH > window.innerHeight - 8) {
                top = Math.max(8, window.innerHeight - popH - 8);
            }
            popover.style.left = left + 'px';
            popover.style.top = top + 'px';
        }

        function buildPopover() {
            var div = document.createElement('div');
            div.className = 'ppk-tp-popover';
            var hOpts = '';
            for (var h = 0; h < 24; h++) {
                var hs = (h < 10 ? '0' : '') + h;
                hOpts += '<option value="' + hs + '">' + hs + '</option>';
            }
            var mOpts = '';
            for (var m = 0; m < 60; m++) {
                var ms = (m < 10 ? '0' : '') + m;
                mOpts += '<option value="' + ms + '">' + ms + '</option>';
            }
            var html = '<div class="ppk-tp-section-label"><span>เลือกเวลา</span><span>24 ชม.</span></div>';
            html += '<div class="ppk-tp-stepper">';
            html += '<div class="ppk-tp-col"><div class="ppk-tp-col-title">ชั่วโมง</div>' +
                '<button type="button" class="ppk-tp-step-btn" data-step="h+">+</button>' +
                '<select class="ppk-tp-select" data-role="h-sel" aria-label="ชั่วโมง">' + hOpts + '</select>' +
                '<button type="button" class="ppk-tp-step-btn" data-step="h-">−</button></div>';
            html += '<div class="ppk-tp-colon">:</div>';
            html += '<div class="ppk-tp-col"><div class="ppk-tp-col-title">นาที</div>' +
                '<button type="button" class="ppk-tp-step-btn" data-step="m+">+</button>' +
                '<select class="ppk-tp-select" data-role="m-sel" aria-label="นาที">' + mOpts + '</select>' +
                '<button type="button" class="ppk-tp-step-btn" data-step="m-">−</button></div>';
            html += '</div>';
            html += '<div class="ppk-tp-footer">';
            html += '<button type="button" class="ppk-tp-btn" data-act="now">เวลาปัจจุบัน</button>';
            html += '<div style="display:flex;gap:6px;">';
            if (!el.required) {
                html += '<button type="button" class="ppk-tp-btn" data-act="clear">ล้าง</button>';
            }
            html += '<button type="button" class="ppk-tp-btn ppk-tp-btn-primary" data-act="done">ตกลง</button>';
            html += '</div></div>';
            div.innerHTML = html;

            div.addEventListener('change', function (e) {
                if (e.target.matches('[data-role="h-sel"]')) {
                    curH = e.target.value;
                    applyValue(curH + ':' + curM, true);
                } else if (e.target.matches('[data-role="m-sel"]')) {
                    curM = e.target.value;
                    applyValue(curH + ':' + curM, true);
                }
            });
            div.addEventListener('click', function (e) {
                var btn = e.target.closest('button');
                if (!btn) return;
                var st = btn.getAttribute('data-step');
                if (st) {
                    var hv = parseInt(curH, 10) || 0;
                    var mv = parseInt(curM, 10) || 0;
                    if (st === 'h+') hv = (hv + 1) % 24;
                    else if (st === 'h-') hv = (hv + 23) % 24;
                    else if (st === 'm+') mv = (mv + 1) % 60;
                    else if (st === 'm-') mv = (mv + 59) % 60;
                    curH = (hv < 10 ? '0' : '') + hv;
                    curM = (mv < 10 ? '0' : '') + mv;
                    applyValue(curH + ':' + curM, true);
                    return;
                }
                var act = btn.getAttribute('data-act');
                if (act === 'now') {
                    applyValue(new Date(), true);
                    close();
                } else if (act === 'clear') {
                    applyValue('', true);
                    close();
                } else if (act === 'done') {
                    applyValue(curH + ':' + curM, true);
                    close();
                }
            });
            return div;
        }

        function onDocClick(e) {
            if (!isOpen) return;
            if (e.target === el || (popover && popover.contains(e.target))) return;
            close();
        }
        function onDocKey(e) {
            if (e.key === 'Escape' && isOpen) close();
        }
        function onWindowScroll(e) {
            if (!isOpen) return;
            if (popover && popover.contains(e.target)) return;
            close();
        }

        function open() {
            if (el.disabled || el.readOnly) return;
            if (_activeTimePickerInst && _activeTimePickerInst !== inst) {
                _activeTimePickerInst.close();
            }
            syncPartsFromInput();
            if (!popover) popover = buildPopover();
            if (!popover.parentNode) document.body.appendChild(popover);
            isOpen = true;
            _activeTimePickerInst = inst;
            updateActiveButtons();
            positionPopover();
            var activeH = popover.querySelector('.ppk-tp-h.active');
            if (activeH) activeH.scrollIntoView({ block: 'center' });
            var activeM = popover.querySelector('.ppk-tp-m.active');
            if (activeM) activeM.scrollIntoView({ block: 'center' });
            document.addEventListener('mousedown', onDocClick, true);
            document.addEventListener('touchstart', onDocClick, true);
            document.addEventListener('keydown', onDocKey, true);
            window.addEventListener('scroll', onWindowScroll, true);
            window.addEventListener('resize', positionPopover);
        }

        function close() {
            if (!isOpen) return;
            isOpen = false;
            if (_activeTimePickerInst === inst) _activeTimePickerInst = null;
            if (popover && popover.parentNode) popover.parentNode.removeChild(popover);
            document.removeEventListener('mousedown', onDocClick, true);
            document.removeEventListener('touchstart', onDocClick, true);
            document.removeEventListener('keydown', onDocKey, true);
            window.removeEventListener('scroll', onWindowScroll, true);
            window.removeEventListener('resize', positionPopover);
        }

        function onInputFocus() { open(); }
        function onInputClick() { if (!isOpen) open(); }
        function onInputBlur() {
            var norm = _normalizeTimeValue(el.value);
            if (el.value.trim() && norm && el.value !== norm) {
                applyValue(norm, true);
            }
        }
        function onInputKeydown(e) {
            if (e.key === 'Enter') {
                onInputBlur();
                close();
            }
        }

        el.addEventListener('focus', onInputFocus);
        el.addEventListener('click', onInputClick);
        el.addEventListener('blur', onInputBlur);
        el.addEventListener('keydown', onInputKeydown);

        var inst = {
            _isPpkTimePicker: true,
            input: el,
            open: open,
            close: close,
            clear: function () { applyValue('', false); },
            setDate: function (val, triggerChange) {
                if (val === null || val === undefined || val === '') {
                    applyValue('', !!triggerChange);
                } else {
                    applyValue(val, !!triggerChange);
                }
            },
            destroy: function () {
                close();
                el.removeEventListener('focus', onInputFocus);
                el.removeEventListener('click', onInputClick);
                el.removeEventListener('blur', onInputBlur);
                el.removeEventListener('keydown', onInputKeydown);
                delete el._flatpickr;
                el.removeAttribute('data-flatpickr-initialized');
            }
        };
        el._flatpickr = inst;
        el.setAttribute('data-flatpickr-initialized', 'true');
        return inst;
    });
    return instances.length === 1 ? instances[0] : instances;
}

// Close picker when user scrolls outside the picker (so popup doesn't stick on screen)
function _attachScrollClose(inst) {
    if (!inst || inst._scrollCloseAttached) return;
    inst._scrollCloseAttached = true;
    var handler = function(e) {
        if (!inst.isOpen) return;
        if (inst.calendarContainer && inst.calendarContainer.contains(e.target)) return;
        inst.close();
    };
    inst._scrollCloseHandler = handler;
    window.addEventListener('scroll', handler, true);
}

// Make mouse wheel scroll change hour/minute on flatpickr time picker
function _attachTimeWheel(inst) {
    if (!inst || !inst.calendarContainer || inst._wheelAttached) return;
    inst._wheelAttached = true;
    var hourEl = inst.hourElement, minEl = inst.minuteElement;
    function bindWheel(el, isHour) {
        if (!el) return;
        el.addEventListener('wheel', function(e) {
            e.preventDefault();
            e.stopPropagation();
            var dir = e.deltaY < 0 ? 1 : -1;
            var cur = parseInt(el.value, 10) || 0;
            var max = isHour ? 23 : 59;
            var next = cur + dir;
            if (next < 0) next = max;
            if (next > max) next = 0;
            el.value = (next < 10 ? '0' : '') + next;
            // trigger flatpickr to recalc
            var ev = new Event('input', { bubbles: true });
            el.dispatchEvent(ev);
            var changeEv = new Event('change', { bubbles: true });
            el.dispatchEvent(changeEv);
        }, { passive: false });
    }
    bindWheel(hourEl, true);
    bindWheel(minEl, false);
}

function initThaiDateTimePicker(selector, options) {
    if (typeof flatpickr === 'undefined') return null;
    return flatpickr(selector, Object.assign({
        enableTime: true,
        dateFormat: 'Y-m-d H:i',
        time_24hr: true,
        allowInput: false,
        altInput: true,
        altFormat: 'j F Y H:i',
        locale: getThaiLocale(),
        formatDate: function(date, format) {
            if (format === 'Y-m-d H:i') {
                var y=date.getFullYear(),m=date.getMonth()+1,d=date.getDate(),h=date.getHours(),mn=date.getMinutes();
                return y+'-'+(m<10?'0':'')+m+'-'+(d<10?'0':'')+d+' '+(h<10?'0':'')+h+':'+(mn<10?'0':'')+mn;
            }
            var hh = date.getHours(), mm = date.getMinutes();
            return date.getDate()+' '+THAI_MONTHS_FULL[date.getMonth()]+' '+(date.getFullYear()+543)+' '+(hh<10?'0':'')+hh+':'+(mm<10?'0':'')+mm;
        },
        onReady: function(s,d,inst){ _patchBEYear(inst); _attachScrollClose(inst); },
        onMonthChange: function(s,d,inst){ _patchBEYear(inst); },
        onYearChange: function(s,d,inst){ _patchBEYear(inst); },
        onOpen: function(s,d,inst){ _patchBEYear(inst); _attachScrollClose(inst); }
    }, options || {}));
}

function initAllThaiDateTimePickers() {
    if (typeof flatpickr !== 'undefined') {
        document.querySelectorAll('input[type="date"]:not([data-flatpickr-initialized]), input.thai-datepicker:not([data-flatpickr-initialized])').forEach(function (el) {
            try { initThaiDatePicker(el); el.setAttribute('data-flatpickr-initialized', 'true'); }
            catch (e) { console.error('initThaiDatePicker failed for', el, e); }
        });
    }
    document.querySelectorAll('input[type="time"]:not([data-flatpickr-initialized]), input.thai-timepicker:not([data-flatpickr-initialized])').forEach(function (el) {
        try { initThaiTimePicker(el); }
        catch (e) { console.error('initThaiTimePicker failed for', el, e); }
    });
}

// Run init multiple times to catch:
// - inputs that exist at DOMContentLoaded (initial pass)
// - inputs whose values are set programmatically by page scripts after DOMContentLoaded
// - inputs that are dynamically inserted later (e.g., modals, lazy-rendered content)
function _scheduleThaiPickerInit() {
    // Pass 1: immediately after DOMContentLoaded — covers static inputs
    setTimeout(initAllThaiDateTimePickers, 50);
    // Pass 2: after page's own DOMContentLoaded handlers finish setting values
    setTimeout(initAllThaiDateTimePickers, 400);
    // Pass 3: late safety net — covers async loads
    setTimeout(initAllThaiDateTimePickers, 1500);

    // Pass 4: MutationObserver — catch dynamically inserted inputs (modals etc.)
    // NOTE: ปิดแล้ว — MutationObserver กับ subtree:true ทำให้เกิด infinite loop:
    //   renderChunk insertAdjacentHTML → observer fires → initAllThaiDateTimePickers()
    //   → flatpickr modifies DOM → observer fires อีก → loop ไม่หยุด → Page Unresponsive
    // แต่ละหน้าต้อง call initAllThaiDateTimePickers() ด้วยตัวเองเมื่อเปิด modal
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _scheduleThaiPickerInit);
} else {
    _scheduleThaiPickerInit();
}


/* ── Mobile Calendar Agenda View (auto-enhances 7-col calendars on <=640px) ── */
function enhanceCalendarsForMobile() {
    var containers = document.querySelectorAll('.calendar-container');
    containers.forEach(function (container) {
        var grid = container.querySelector('.calendar-grid');
        if (!grid) return;

        // Ensure toggle bar exists
        var toggleBar = container.querySelector('.ppk-cal-view-toggle');
        if (!toggleBar) {
            toggleBar = document.createElement('div');
            toggleBar.className = 'ppk-cal-view-toggle';
            toggleBar.innerHTML =
                '<button type="button" class="ppk-cal-toggle-btn active" data-cal-mode="agenda">📱 รายการคิว</button>' +
                '<button type="button" class="ppk-cal-toggle-btn" data-cal-mode="grid">📅 ปฏิทินเดือน</button>';
            grid.parentNode.insertBefore(toggleBar, grid);
            // Default to agenda mode on mobile screens
            if (window.innerWidth <= 640) {
                container.classList.add('ppk-agenda-mode');
            }
            toggleBar.addEventListener('click', function (e) {
                var btn = e.target.closest('.ppk-cal-toggle-btn');
                if (!btn) return;
                toggleBar.querySelectorAll('.ppk-cal-toggle-btn').forEach(function (b) { b.classList.remove('active'); });
                btn.classList.add('active');
                if (btn.getAttribute('data-cal-mode') === 'agenda') {
                    container.classList.add('ppk-agenda-mode');
                } else {
                    container.classList.remove('ppk-agenda-mode');
                }
            });
        }

        // Ensure agenda container exists
        var agenda = container.querySelector('.ppk-cal-agenda');
        if (!agenda) {
            agenda = document.createElement('div');
            agenda.className = 'ppk-cal-agenda';
            grid.parentNode.insertBefore(agenda, grid.nextSibling);
        }

        // Build mobile agenda cards from rendered calendar-day cells
        var monthLabel = (container.querySelector('.calendar-month-year') || {}).textContent || '';
        var days = grid.querySelectorAll('.calendar-day:not(.other-month)');
        agenda.innerHTML = '';
        var itemCount = 0;

        days.forEach(function (dayCell) {
            var events = dayCell.querySelectorAll('.queue-item, .trip-bar');
            if (!events || events.length === 0) return;
            itemCount += events.length;

            var numEl = dayCell.querySelector('.calendar-day-number');
            var dayNum = numEl ? numEl.textContent.trim() : '';
            var isToday = dayCell.classList.contains('today');

            var card = document.createElement('div');
            card.className = 'ppk-agenda-day' + (isToday ? ' is-today' : '');

            var header = document.createElement('div');
            header.className = 'ppk-agenda-date';
            header.innerHTML = '<span>วันที่ ' + escapeHtml(dayNum) + (monthLabel ? ' ' + escapeHtml(monthLabel) : '') + (isToday ? ' <span class="badge badge-primary">วันนี้</span>' : '') + '</span>' +
                '<span class="badge badge-info">' + events.length + ' รายการ</span>';
            header.style.cursor = 'pointer';
            header.addEventListener('click', function () { dayCell.click(); });
            card.appendChild(header);

            var list = document.createElement('div');
            list.className = 'ppk-agenda-events';
            events.forEach(function (evEl) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'ppk-agenda-item';
                var txt = evEl.getAttribute('title');
                if (!txt) {
                    if (evEl.children && evEl.children.length > 0) {
                        txt = Array.from(evEl.children)
                            .map(function (c) { return (c.textContent || '').replace(/\s+/g, ' ').trim(); })
                            .filter(Boolean)
                            .join(' · ');
                    } else {
                        txt = (evEl.textContent || '').replace(/\s+/g, ' ').trim();
                    }
                } else {
                    txt = txt.replace(/\s+/g, ' ').trim();
                }
                btn.innerHTML = '<span style="flex:1;">' + escapeHtml(txt) + '</span><span style="color:var(--color-primary);font-size:0.85rem;">ดู ›</span>';
                btn.addEventListener('click', function () {
                    evEl.click();
                });
                list.appendChild(btn);
            });
            card.appendChild(list);
            agenda.appendChild(card);
        });

        if (itemCount === 0) {
            agenda.innerHTML = '<div class="empty-state" style="padding:20px 12px;"><div class="empty-state-icon">📅</div><div class="empty-state-text">ไม่มีคิวในเดือนนี้ (แตะ "ปฏิทินเดือน" เพื่อดูทุกวัน)</div></div>';
        }
    });
}

(function () {
    var _calTimer = null;
    function scheduleCalEnhance() {
        if (_calTimer) clearTimeout(_calTimer);
        _calTimer = setTimeout(enhanceCalendarsForMobile, 180);
    }
    function initCalObserver() {
        var grids = document.querySelectorAll('.calendar-grid');
        if (!grids.length) return;
        scheduleCalEnhance();
        if (typeof MutationObserver === 'undefined') return;
        grids.forEach(function (g) {
            var obs = new MutationObserver(scheduleCalEnhance);
            obs.observe(g, { childList: true, subtree: true });
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initCalObserver);
    else initCalObserver();
})();

// ===== Shared PPK Personnel Directory Searchable Picker (Auto-synced monthly from ppk.ac.th) =====
window._ppkStaffDirPromise = null;
window.loadPpkStaffDirectory = function () {
    if (window._ppkStaffDirPromise) return window._ppkStaffDirPromise;
    window._ppkStaffDirPromise = (async function () {
        try {
            var cached = sessionStorage.getItem('ppk_staff_dir_v1');
            if (cached) {
                var parsed = JSON.parse(cached);
                if (parsed && parsed.ts && (Date.now() - parsed.ts) < 600000 && Array.isArray(parsed.directory) && parsed.directory.length) {
                    return parsed;
                }
            }
        } catch (e) {}
        try {
            var resp = await fetch('/api/usage/staff-names?full=1');
            if (!resp.ok) return { names: [], directory: [], synced_at: null };
            var res = await resp.json();
            var data = (res && res.data) ? res.data : (res || {});
            var dir = Array.isArray(data.directory) ? data.directory : (Array.isArray(data) ? data.map(function (n) { return { name: n, title: '', full_name_only: n, department: '' }; }) : []);
            var out = { names: data.names || dir.map(function (d) { return d.name; }), directory: dir, synced_at: data.synced_at || null, ts: Date.now() };
            try { sessionStorage.setItem('ppk_staff_dir_v1', JSON.stringify(out)); } catch (e) {}
            return out;
        } catch (e) {
            return { names: [], directory: [], synced_at: null };
        }
    })();
    return window._ppkStaffDirPromise;
};

window.attachPpkStaffPicker = function (inputEl, opts) {
    if (!inputEl || inputEl._ppkStaffPickerBound) return;
    inputEl._ppkStaffPickerBound = true;
    opts = opts || {};
    var allowExternal = opts.allowExternal !== false;
    var dropdown = null;
    var directory = [];

    window.loadPpkStaffDirectory().then(function (data) {
        directory = (data && Array.isArray(data.directory)) ? data.directory : [];
    });

    function closeDrop() {
        if (dropdown && dropdown.parentNode) dropdown.parentNode.removeChild(dropdown);
        dropdown = null;
    }

    function renderDrop() {
        if (inputEl.readOnly || inputEl.disabled) { closeDrop(); return; }
        var q = (inputEl.value || '').trim().toLowerCase();
        // แสดงเฉพาะเมื่อเริ่มพิมพ์ตั้งแต่ 2 ตัวอักษรขึ้นไป เพื่อไม่ให้รกหน้าจอ
        if (q.length < 2) { closeDrop(); return; }
        var matches = directory.filter(function (item) {
            return (item.name && item.name.toLowerCase().indexOf(q) !== -1) ||
                   (item.full_name_only && item.full_name_only.toLowerCase().indexOf(q) !== -1);
        }).slice(0, 5);

        if (!matches.length) { closeDrop(); return; }

        if (!dropdown) {
            dropdown = document.createElement('div');
            dropdown.className = 'ppk-staff-picker-drop';
            dropdown.style.cssText = 'position:fixed;z-index:99998;background:#fff;border:1px solid #cbd5e1;border-radius:10px;box-shadow:0 8px 20px rgba(15,23,42,.14);max-height:190px;overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:inherit;';
            document.body.appendChild(dropdown);
        }
        var rect = inputEl.getBoundingClientRect();
        var w = Math.max(rect.width, 220);
        var left = Math.min(rect.left, window.innerWidth - w - 8);
        if (left < 8) left = 8;
        var top = rect.bottom + 4;
        if (top + 190 > window.innerHeight && rect.top > 200) top = Math.max(8, rect.top - 194);
        dropdown.style.width = w + 'px';
        dropdown.style.left = left + 'px';
        dropdown.style.top = top + 'px';

        var html = '';
        matches.forEach(function (item, idx) {
            html += '<div data-idx="' + idx + '" style="padding:7px 10px;border-bottom:1px solid #f1f5f9;cursor:pointer;">' +
                '<div style="font-size:0.84rem;font-weight:700;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(item.name) + '</div>' +
                (item.department ? '<div style="font-size:0.7rem;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(item.department) + '</div>' : '') +
            '</div>';
        });
        dropdown.innerHTML = html;

        dropdown.onmousedown = function (e) { e.preventDefault(); };
        dropdown.onclick = function (e) {
            var row = e.target.closest('[data-idx]');
            if (!row) return;
            var picked = matches[parseInt(row.getAttribute('data-idx'), 10)];
            if (!picked) return;
            inputEl.value = opts.useFullNameOnly ? (picked.full_name_only || picked.name) : picked.name;
            inputEl.dataset.staffPicked = '1';
            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
            inputEl.dispatchEvent(new Event('change', { bubbles: true }));
            closeDrop();
            if (typeof opts.onSelect === 'function') opts.onSelect(picked);
        };
    }

    inputEl.addEventListener('input', function () {
        if (inputEl.dataset.staffPicked === '1') inputEl.dataset.staffPicked = '0';
        renderDrop();
    });
    inputEl.addEventListener('blur', function () { setTimeout(closeDrop, 150); });
};
