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

function renderQROnlyNavigation() {
    var carQuery = '';
    try {
        var params = new URLSearchParams(window.location.search);
        var carId = params.get('car') || params.get('car_id') || '';
        if (carId) carQuery = '?car=' + encodeURIComponent(carId);
    } catch (e) {}
    var loggedIn = checkAuth();
    return '<div class="nav">' +
        (carQuery ? '<a class="nav-btn" href="qr-hub.html' + carQuery + '" data-page="qr-hub">🚐 หน้าหลักรถ</a>' : '<a class="nav-btn" href="qr-scan.html" data-page="qr-scan">📷 สแกน QR</a>') +
        '<a class="nav-btn" href="qr-usage-record.html' + carQuery + '" data-page="qr-usage-record">🚗 ใช้รถ</a>' +
        '<a class="nav-btn" href="qr-fuel-record.html' + carQuery + '" data-page="qr-fuel-record">⛽ น้ำมัน</a>' +
        '<a class="nav-btn" href="qr-daily-check.html' + carQuery + '" data-page="qr-daily-check">🔧 ตรวจสภาพ</a>' +
        (loggedIn
            ? '<a class="nav-btn" href="dashboard.html" style="background:#4338ca;color:white;border-color:#6366f1;">🏠 แอปหลัก</a>'
            : '<a class="nav-btn" href="login.html" style="background:#4338ca;color:white;border-color:#6366f1;">🔐 เข้าสู่ระบบ</a>') +
        '</div>';
}

function renderMobileBottomNav() {
    var user = getCurrentUser();
    if (!user) return '';
    var isDriver = user.role === 'driver' || !!user.driver_id;
    var hasQueue = hasModulePermission('queue', 'edit') || hasPermission(['admin', 'super_admin']);
    var hasRepair = hasModulePermission('repair', 'view') || hasPermission(['admin', 'super_admin']);

    var items = [];
    if (isDriver && !hasPermission(['admin', 'super_admin'])) {
        items = [
            { href: 'dashboard.html', page: 'dashboard', icon: '🏠', label: 'หน้าแรก' },
            { href: 'driver-history.html', page: 'driver-history', icon: '📋', label: 'คิว/ลางาน' },
            { href: 'qr-scan.html', page: 'qr-scan', icon: '📷', label: 'สแกน QR', cls: 'mbn-qr' },
            { href: 'repair.html', page: 'repair', icon: '🔧', label: 'แจ้งซ่อม' }
        ];
    } else if (hasQueue || hasPermission(['admin', 'super_admin'])) {
        items = [
            { href: 'dashboard.html', page: 'dashboard', icon: '🏠', label: 'หน้าแรก' },
            { href: 'queue-manage.html', page: 'queue,queue-calendar', icon: '📅', label: 'จัดคิว' },
            { href: 'vehicle-request.html?v=2', page: 'vehicle-request', icon: '📝', label: 'ขอใช้รถ' },
            { href: hasRepair ? 'repair.html' : 'reports.html', page: hasRepair ? 'repair' : 'reports', icon: hasRepair ? '🔧' : '📊', label: hasRepair ? 'งานซ่อม' : 'รายงาน' }
        ];
    } else {
        items = [
            { href: 'dashboard.html', page: 'dashboard', icon: '🏠', label: 'หน้าแรก' },
            { href: 'vehicle-request.html?v=2', page: 'vehicle-request', icon: '📝', label: 'ขอใช้รถ' },
            { href: 'evaluate-trip.html', page: 'evaluate-trip', icon: '⭐', label: 'ประเมิน' },
            { href: 'notifications.html', page: 'notifications', icon: '🔔', label: 'แจ้งเตือน' }
        ];
    }

    var html = '<nav class="mobile-bottom-nav" id="mobile-bottom-nav" aria-label="เมนูหลักมือถือ">';
    items.forEach(function (it) {
        html += '<a class="mbn-item' + (it.cls ? ' ' + it.cls : '') + '" href="' + it.href + '" data-page="' + it.page + '">' +
            '<span class="mbn-icon">' + it.icon + '</span>' +
            '<span class="mbn-label">' + it.label + '</span>' +
            '</a>';
    });
    html += '<button type="button" class="mbn-item" id="mbn-more-btn" data-sidebar-toggle="1" aria-label="เมนูทั้งหมด">' +
        '<span class="mbn-icon">&#9776;</span>' +
        '<span class="mbn-label">เมนู</span>' +
        '</button>';
    html += '</nav>';
    return html;
}

function _sidebarItem(href, page, icon, label) {
    return '<a class="sidebar-item" href="' + href + '" data-page="' + page + '">' +
        '<span class="si-icon">' + icon + '</span>' +
        '<span class="si-label">' + label + '</span>' +
        '</a>';
}

function _sidebarSection(title) {
    return '<div class="sidebar-section-title">' + title + '</div>';
}

function _sidebarGroupBegin(id, title, icon = '📁') {
    return '<div class="sidebar-group" id="sg-' + id + '">' +
           '<button type="button" class="sidebar-group-header" aria-expanded="false" onclick="toggleSidebarGroup(\'' + id + '\')">' +
           '<span class="si-icon">' + icon + '</span>' +
           '<span class="si-label">' + title + '</span>' +
           '<span class="si-chevron">▼</span>' +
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
        '<div class="sidebar-brand-icon">🚐</div>' +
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

    // ── หน้าแรกและขอใช้รถ ──
    nav += _sidebarItem('dashboard.html', 'dashboard', '🏠', 'หน้าแรก');
    if (user.role !== 'driver') nav += _sidebarItem('vehicle-request.html?v=2', 'vehicle-request', '📝', 'ขอใช้รถ');

    // ── 1. คิวและการใช้รถ ──
    var hasQueue = hasModulePermission('queue', 'edit') || hasPermission(['admin']);
    var hasUsage = hasModulePermission('usage_log', 'view') || hasPermission(['admin']);
    var hasHistory = user.driver_id || user.role === 'driver' || hasPermission(['admin']);
    var hasRepair = hasModulePermission('repair', 'view') || hasPermission(['admin']);
    var isDriver = user.role === 'driver' || !!user.driver_id;
    var canScanQR = hasUsage || hasRepair || user.role === 'driver' || hasPermission(['admin']);

    if (hasQueue || hasUsage || hasHistory || canScanQR) {
        nav += _sidebarGroupBegin('queue', 'คิวและการใช้รถ', '📅');
        if (hasQueue) nav += _sidebarItem('queue-manage.html', 'queue', '📅', 'จัดการคิวรถ');
        if (hasUsage) nav += _sidebarItem('usage-log.html', 'usage-log', '📝', 'บันทึกการใช้รถ');
        if (hasHistory) nav += _sidebarItem('driver-history.html', 'driver-history', '📋', 'คิวและประวัติส่วนตัว');
        if (canScanQR) nav += _sidebarItem('qr-scan.html', 'qr-scan', '📱', 'สแกน QR Code');
        nav += _sidebarGroupEnd();
    }

    // ── 2. ระบบน้ำมัน ──
    if (hasModulePermission('fuel', 'view') || hasPermission(['admin'])) {
        nav += _sidebarGroupBegin('fuel', 'ระบบน้ำมัน', '⛽');
        nav += _sidebarItem('fuel-record.html', 'fuel-record', '⛽', 'บันทึกเติมน้ำมัน');
        nav += _sidebarItem('fuel-reconcile.html', 'fuel-reconcile', '📄', 'เปรียบเทียบบิลน้ำมัน');
        nav += _sidebarItem('fuel-ledger.html', 'fuel-ledger', '📒', 'ทะเบียนควบคุมน้ำมัน');
        nav += _sidebarGroupEnd();
    }

    // ── 3. ระบบซ่อม ──
    if (hasRepair || isDriver) {
        nav += _sidebarGroupBegin('repair', 'ระบบซ่อมและตรวจสภาพ', '🔧');
        if (hasRepair) {
            nav += _sidebarItem('repair.html', 'repair', '🔧', 'งานซ่อม');
            nav += _sidebarItem('repair-history.html', 'repair-history', '📋', 'ประวัติซ่อม');
            nav += _sidebarItem('maintenance-alerts.html', 'maintenance-alerts', '🔔', 'แจ้งเตือนครบกำหนด');
            nav += _sidebarItem('repair-inspection.html', 'repair-inspection', '🔍', 'ตรวจสภาพ');
        } else if (isDriver) {
            nav += _sidebarItem('repair.html', 'repair', '🔧', 'แจ้งซ่อม');
        }
        nav += _sidebarItem('incident.html', 'incident', '🚨', 'รายงานเหตุการณ์');
        nav += _sidebarGroupEnd();
    }

    // ── 4. ระบบประเมิน ──
    nav += _sidebarGroupBegin('evaluation', 'ระบบประเมิน', '⭐');
    nav += _sidebarItem('evaluation-guide.html', 'evaluation-guide', '📖', 'เกณฑ์และคำอธิบาย');
    nav += _sidebarItem('evaluate-trip.html', 'evaluate-trip', '📝', 'ประเมินโดยผู้ใช้บริการ');
    nav += _sidebarItem('driver-performance.html', 'driver-performance', '⚖️', 'ประเมินโดยกรรมการ/สถิติ');
    nav += _sidebarItem('print-executive-summary.html', 'print-executive-summary', '📑', 'สรุปผลประเมินเสนอ ผอ.');
    nav += _sidebarGroupEnd();

    // ── 5. รายงานและสถิติ ──
    if (hasModulePermission('reports', 'view') || hasPermission(['admin'])) {
        nav += _sidebarGroupBegin('reports', 'รายงานและสถิติ', '📊');
        nav += _sidebarItem('reports.html', 'reports', '📊', 'รายงานและสถิติ');
        nav += _sidebarItem('vehicle-timeline.html', 'vehicle-timeline', '🚗', 'ไทม์ไลน์รถ');
        nav += _sidebarItem('executive-dashboard.html', 'executive-dashboard', '📈', 'Dashboard ผู้บริหาร');
        nav += _sidebarItem('basic-info.html', 'basic-info', '📋', 'ข้อมูลรถและพนักงาน');
        nav += _sidebarGroupEnd();
    }

    // ── ข้อมูลยานพาหนะและพนักงานขับรถ ──
    var hasVehicles = hasModulePermission('vehicles', 'view') || hasPermission(['admin']);
    var hasDrivers = hasModulePermission('drivers', 'view') || hasPermission(['admin']);
    if (hasVehicles || hasDrivers) {
        nav += _sidebarGroupBegin('fleet', 'ยานพาหนะและคนขับ', '🚙');
        if (hasVehicles) nav += _sidebarItem('vehicles.html', 'vehicles', '🚙', 'ข้อมูลรถ');
        if (hasDrivers) nav += _sidebarItem('drivers.html', 'drivers', '👷', 'ข้อมูลพนักงานขับรถ');
        if (hasVehicles) nav += _sidebarItem('tax-insurance.html', 'tax-insurance', '📄', 'ภาษี/ประกัน/ตรอ.');
        if (hasVehicles) nav += _sidebarItem('qr-manage.html', 'qr-manage', '📱', 'จัดการ QR Code');
        nav += _sidebarGroupEnd();
    }

    // ── 6. ตั้งค่าส่วนตัว ──
    nav += _sidebarGroupBegin('profile', 'ตั้งค่าส่วนตัว', '👤');
    nav += _sidebarItem('profile.html', 'profile', '👤', 'โปรไฟล์ของฉัน');
    nav += _sidebarItem('notifications.html', 'notifications', '🔔', 'การแจ้งเตือน');
    nav += _sidebarItem('change-password.html', 'change-password', '🔑', 'เปลี่ยนรหัสผ่าน');
    nav += _sidebarGroupEnd();

    // ── 7. ผู้ดูแลระบบ ──
    if (hasPermission(['admin', 'super_admin'])) {
        nav += _sidebarGroupBegin('admin', 'ผู้ดูแลระบบ', '🛡️');
        
        nav += '<div class="sidebar-sub-label" style="padding-left: 20px;">ผู้ใช้งาน</div>';
        nav += _sidebarItem('user-management.html', 'user-management', '👥', 'จัดการผู้ใช้');

        nav += '<div class="sidebar-sub-label" style="padding-left: 20px;">ระบบ</div>';
        nav += _sidebarItem('admin-settings.html', 'settings', '⚙️', 'ตั้งค่าระบบ');
        nav += _sidebarItem('mileage-correction.html', 'mileage-correction', '🔧', 'แก้ไขเลขไมล์');
        nav += _sidebarItem('audit-log.html', 'audit-log', '📜', 'บันทึกกิจกรรม');
        nav += _sidebarItem('backup-recovery.html', 'backup-recovery', '💾', 'สำรอง/กู้คืน');
        nav += _sidebarGroupEnd();

        // ── ดูมุมมองตามบทบาท ──
        nav += '<div class="sidebar-divider"></div>';
        nav += '<div class="sidebar-section-title">ดูมุมมองตามบทบาท</div>';
        nav += '<div class="role-preview-group">';
        nav += '<button class="role-preview-btn" onclick="previewRole(\'admin\')"><span class="rp-icon">🛡️</span>ผู้ดูแลระบบ</button>';
        nav += '<button class="role-preview-btn" onclick="previewRole(\'manager\')"><span class="rp-icon">📋</span>ผู้จัดการ</button>';
        nav += '<button class="role-preview-btn" onclick="previewRole(\'driver\')"><span class="rp-icon">🚗</span>พนักงานขับรถ</button>';
        nav += '<button class="role-preview-btn" onclick="previewRole(\'requester\')"><span class="rp-icon">📝</span>ผู้ขอใช้รถ</button>';
        nav += '</div>';
    }

    // ── ช่วยเหลือ ──
    nav += _sidebarGroupBegin('help', 'ช่วยเหลือ', '❓');
    nav += _sidebarItem('user-guide.html', 'user-guide', '📖', 'วิธีใช้งาน');
    nav += _sidebarItem('glossary.html', 'glossary', '📚', 'อภิธานศัพท์');
    nav += _sidebarGroupEnd();

    nav += '<div class="sidebar-divider"></div>';
    nav += '<a class="sidebar-item sidebar-item-logout" href="#" onclick="logout();return false;">' +
        '<span class="si-icon">🚪</span><span class="si-label">ออกจากระบบ</span></a>';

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

function renderNav() {
    var pathname = (window.location && window.location.pathname) ? window.location.pathname : '';
    var isQRFieldPage = /(qr-usage-record|qr-fuel-record|qr-daily-check)/i.test(pathname);

    if (isQRFieldPage) {
        // Focused Field Kiosk Mode: always keep QR pages clean & fast on mobile (whether logged in or guest)
        document.body.classList.add('qr-page');
        var qrNavContainer = document.getElementById('navigation');
        if (qrNavContainer) {
            qrNavContainer.innerHTML = renderQROnlyNavigation();
            setActiveMenu();
        }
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
        if (!document.querySelector('.standalone-topbar, .no-print-topbar') && !/login|register|forgot-password|index/i.test(pathname)) {
            var mustChange = currentUser && (currentUser.must_change_password === true || currentUser.must_change_password === 1 || currentUser.mustChangePassword === true);
            var stBar = document.createElement('div');
            stBar.className = 'standalone-topbar no-print';
            stBar.innerHTML = mustChange
                ? '<span style="font-weight:600;font-size:.92rem;">🔑 ตั้งรหัสผ่านใหม่</span><button type="button" class="standalone-back-btn" onclick="logout()">🚪 ออกจากระบบ</button>'
                : '<a class="standalone-back-btn" href="dashboard.html" onclick="if(history.length>1){history.back();return false;}">← กลับหน้าหลัก</a><a class="standalone-back-btn" href="dashboard.html">🏠 หน้าแรก</a>';
            body.insertBefore(stBar, body.firstChild);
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
    var pageTitle = headerEl ? (headerEl.querySelector('h1') || {}).textContent || document.title : document.title;
    var topbar = document.createElement('div');
    topbar.className = 'topbar';
    topbar.innerHTML =
        '<button class="topbar-hamburger" id="topbar-hamburger" aria-label="เมนู">&#9776;</button>' +
        '<div class="topbar-title">' + escapeHtml(pageTitle) + '</div>' +
        '<div class="topbar-user">' +
        '<a href="profile.html" class="topbar-avatar" title="โปรไฟล์ของฉัน" style="text-decoration:none;">' + escapeHtml(initials) + '</a>' +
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
            '📱 กำลังเปิดผ่าน <strong>' + appName + '</strong> — แนะนำแตะ <strong>⋯</strong> มุมขวาบน เลือก <strong>"เปิดในเบราว์เซอร์"</strong> เพื่อใช้งานและพิมพ์เอกสารได้เต็มรูปแบบ' +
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

/* ── PWA: register service worker + inject manifest ── */
(function(){
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('/sw.js').then(function(reg){
      // When a new SW takes control (after our v8→v9 cache strategy upgrade or any future update),
      // reload once so the page picks up fresh JS/CSS immediately on mobile.
      var refreshed=false;
      navigator.serviceWorker.addEventListener('controllerchange',function(){
        if(refreshed)return;
        refreshed=true;
        window.location.reload();
      });
      // If a waiting worker exists, tell it to activate immediately
      if(reg.waiting)reg.waiting.postMessage({type:'SKIP_WAITING'});
      reg.addEventListener('updatefound',function(){
        var nw=reg.installing;
        if(!nw)return;
        nw.addEventListener('statechange',function(){
          if(nw.state==='installed'&&navigator.serviceWorker.controller){
            nw.postMessage({type:'SKIP_WAITING'});
          }
        });
      });
    }).catch(function(e){console.warn('SW registration failed',e)});
  }
  if(!document.querySelector('link[rel="manifest"]')){var l=document.createElement('link');l.rel='manifest';l.href='/manifest.json';document.head.appendChild(l)}
  if(!document.querySelector('meta[name="theme-color"]')){var m=document.createElement('meta');m.name='theme-color';m.content='#6366f1';document.head.appendChild(m)}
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
        var months = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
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
        },
        onReady: function(selDates, dStr, inst) { _patchBEYear(inst); _attachScrollClose(inst); },
        onMonthChange: function(selDates, dStr, inst) { _patchBEYear(inst); },
        onYearChange: function(selDates, dStr, inst) { _patchBEYear(inst); },
        onOpen: function(selDates, dStr, inst) { _patchBEYear(inst); _attachScrollClose(inst); }
    };
    return flatpickr(selector, Object.assign(baseOpts, options || {}));
}

function initThaiTimePicker(selector, options) {
    if (typeof flatpickr === 'undefined') return null;
    var fp = flatpickr(selector, Object.assign({
        enableTime: true,
        noCalendar: true,
        dateFormat: 'H:i',
        time_24hr: true,
        allowInput: true,
        minuteIncrement: 1,
        locale: getThaiLocale(),
        onReady: function(selDates, dStr, inst) { _attachTimeWheel(inst); _attachScrollClose(inst); },
        onOpen: function(selDates, dStr, inst) { _attachTimeWheel(inst); _attachScrollClose(inst); }
    }, options || {}));
    return fp;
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
    if (typeof flatpickr === 'undefined') return;
    document.querySelectorAll('input[type="date"]:not([data-flatpickr-initialized]), input.thai-datepicker:not([data-flatpickr-initialized])').forEach(function (el) {
        try { initThaiDatePicker(el); el.setAttribute('data-flatpickr-initialized', 'true'); }
        catch (e) { console.error('initThaiDatePicker failed for', el, e); }
    });
    document.querySelectorAll('input[type="time"]:not([data-flatpickr-initialized]), input.thai-timepicker:not([data-flatpickr-initialized])').forEach(function (el) {
        try { initThaiTimePicker(el); el.setAttribute('data-flatpickr-initialized', 'true'); }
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
