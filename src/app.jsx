    const { useState, useEffect, useCallback, useMemo, useRef } = React;

    /* ============================================================
     * 工具函数区
     * ============================================================ */

    /* 净化用户输入：将可能包含 HTML 的文本安全转义 */
    const escapeHtml = (str) => {
      if (str == null) return '';
      const div = document.createElement('div');
      div.textContent = String(str);
      return div.innerHTML;
    };

    // 清洗患者数据：非法字段置默认值，绝不整条删除（防止用户数据静默丢失）
    // 与表单提交校验对齐：age ∈ [0,150]、fee ≥ 0
    const sanitizePatient = (p) => {
      if (!p || typeof p !== 'object') return null;
      const out = { ...p };
      if (!out.id || typeof out.id !== 'string') out.id = genId();
      if (typeof out.name !== 'string' || !out.name.trim()) out.name = '未命名患者';
      if (Array.isArray(out.startTime) || typeof out.startTime !== 'string') out.startTime = '';
      if (Array.isArray(out.endTime) || typeof out.endTime !== 'string') out.endTime = '';
      const feeNum = Number(out.fee);
      if (out.fee != null && out.fee !== '') {
        out.fee = Number.isFinite(feeNum) && feeNum >= 0 ? feeNum : null;
      }
      const ageNum = Number(out.age);
      if (out.age != null && out.age !== '') {
        out.age = Number.isInteger(ageNum) && ageNum >= 0 && ageNum <= 150 ? ageNum : null;
      }
      // 其余文本字段强制转字符串，杜绝脏类型
      ['department', 'disease', 'notes', 'gender'].forEach((k) => {
        if (out[k] == null) { out[k] = ''; } else if (typeof out[k] !== 'string') { out[k] = String(out[k]); }
      });
      return out;
    };

    // 金额转分（整数运算，避免浮点误差）
    const yuanToFen = (yuan) => Math.round((Number(yuan) || 0) * 100);
    const fenToYuan = (fen) => (fen / 100).toFixed(2);

    // 日期 → YYYY-MM-DD（本地时区）
    const toDateKey = (date) => {
      const y = date.getFullYear();
      const m = String(date.getMonth() + 1).padStart(2, '0');
      const d = String(date.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    };

    const getTodayKey = () => toDateKey(new Date());

    // 生成唯一 ID — 时间戳(ms) + 高熵随机(base36, 12位) + 进程计数器
    let _idCounter = 0;
    const genId = () => {
      const ts = Date.now().toString(36);
      const rand = Math.random().toString(36).slice(2, 14);
      _idCounter = (_idCounter + 1) % 2147483647;
      return `${ts}-${rand}-${_idCounter.toString(36)}`;
    };

    // 中文格式化日期
    const formatDateCN = (dateKey) => {
      const date = new Date(dateKey + 'T00:00:00');
      const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${weekdays[date.getDay()]}`;
    };

    // localStorage 键名（按天隔离）
    const getStorageKey = (dateKey, type) => `schedule_${dateKey}_${type}`;

    // 计算【某天 patients】的已完成流水（整数分运算，避免浮点误差）
    const calcDailyRevenueFen = (patients) => {
      return patients
        .filter(p => p.completed && p.fee)
        .reduce((sum, p) => sum + yuanToFen(p.fee), 0);
    };
    const calcDailyRevenue = (patients) => calcDailyRevenueFen(patients) / 100;

    // 扫描 localStorage，按月汇总所有已完成患者费用
    // 返回 { 'YYYY-MM': 金额, ... }（使用整数分运算）
    const scanMonthlyRevenue = () => {
      const result = {};
      const regex = /^schedule_(\d{4}-\d{2})-\d{2}_patients$/;
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        const match = key && regex.exec(key);
        if (!match) continue;
        const monthKey = match[1];
        try {
          const arr = JSON.parse(localStorage.getItem(key) || '[]');
          if (!Array.isArray(arr)) continue;
          const sumFen = arr
            .filter(p => p && p.completed && p.fee)
            .reduce((s, p) => s + yuanToFen(p.fee), 0);
          result[monthKey] = (result[monthKey] || 0) + sumFen;
        } catch (e) { /* 忽略坏数据 */ }
      }
      // 分转元
      for (const k in result) { result[k] = result[k] / 100; }
      return result;
    };

    // 获取某天患者状态：'none' | 'pending' | 'done'
    const getDayStatus = (dateKey) => {
      try {
        const arr = JSON.parse(localStorage.getItem(getStorageKey(dateKey, 'patients')) || '[]');
        if (arr.length === 0) return 'none';
        const allDone = arr.every(p => p.completed);
        return allDone ? 'done' : 'pending';
      } catch (e) {
        return 'none';
      }
    };

    // 获取某天流水（用于日历格子里小字显示）
    const getDayRevenue = (dateKey) => {
      try {
        const arr = JSON.parse(localStorage.getItem(getStorageKey(dateKey, 'patients')) || '[]');
        return calcDailyRevenue(arr);
      } catch (e) {
        return 0;
      }
    };

    // 生成日历网格数据（周一起始）
    // 返回数组，元素为 day 数字 或 null（空格）
    const getCalendarDays = (year, month) => {
      const firstDay = new Date(year, month, 1);
      // 周日=0，周一起始需要偏移
      const offset = (firstDay.getDay() + 6) % 7;
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      const cells = [];
      for (let i = 0; i < offset; i++) cells.push(null);
      for (let d = 1; d <= daysInMonth; d++) cells.push(d);
      while (cells.length % 7 !== 0) cells.push(null);
      return cells;
    };

    // 把 number 格式化成带千分位的金额字符串
    const formatMoney = (n) => Number(n || 0).toLocaleString('zh-CN');

    /* ============================================================
     * 提醒时间相关工具函数
     * ============================================================ */
    // 从 localStorage 读取提醒时间设置；若无则写入默认值
    const loadReminderTimes = () => {
      try {
        const raw = localStorage.getItem('reminder_times');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch (e) { /* 忽略坏数据 */ }
      // 首次打开：写入默认值 15:30 已启用
      const defaults = [{ time: '15:30', enabled: true }];
      try { localStorage.setItem('reminder_times', JSON.stringify(defaults)); } catch (e) { /* 忽略 */ }
      return defaults;
    };

    // 保存提醒时间设置到 localStorage
    const saveReminderTimes = (times) => {
      try { localStorage.setItem('reminder_times', JSON.stringify(times)); } catch (e) { /* 忽略 */ }
    };

    // 获取今天的未完成患者 + 待办数量（直接从 localStorage 读）
    const getTodayPendingCount = () => {
      const todayKey = getTodayKey();
      try {
        const pArr = JSON.parse(localStorage.getItem(getStorageKey(todayKey, 'patients')) || '[]');
        const tArr = JSON.parse(localStorage.getItem(getStorageKey(todayKey, 'todos')) || '[]');
        const pendingP = pArr.filter(p => !p.completed).length;
        const pendingT = tArr.filter(t => !t.completed).length;
        return pendingP + pendingT;
      } catch (e) { return 0; }
    };

    /* ============================================================
     * F4: 提醒声音工具函数
     * ============================================================ */
    // 读取提醒声音开关（默认 true）
    const loadReminderSoundEnabled = () => {
      try { const v = localStorage.getItem('reminder_sound_enabled'); if (v !== null) return v === 'true'; } catch (e) { /* 忽略 */ }
      return true;
    };
    // 保存提醒声音开关
    const saveReminderSoundEnabled = (enabled) => {
      try { localStorage.setItem('reminder_sound_enabled', String(enabled)); } catch (e) { /* 忽略 */ }
    };
    // 播放提醒蜂鸣声（Web Audio API，800Hz 方波 200ms × 3 次）
    const playReminderBeep = () => {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        for (let i = 0; i < 3; i++) {
          const startTime = ctx.currentTime + i * 0.3;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'square';
          osc.frequency.value = 800;
          gain.gain.setValueAtTime(0.3, startTime);
          gain.gain.linearRampToValueAtTime(0, startTime + 0.2);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(startTime);
          osc.stop(startTime + 0.2);
        }
        setTimeout(() => { try { ctx.close(); } catch (e) { /* 忽略 */ } }, 1200);
      } catch (e) { /* 忽略音频错误 */ }
    };
    // 检查开关后播放提醒声
    const playReminderSoundIfEnabled = () => {
      if (loadReminderSoundEnabled()) playReminderBeep();
    };

    /* ============================================================
     * F1: CSV 导出工具函数
     * ============================================================ */
    // 将本月所有患者数据导出为 CSV 字符串（含 BOM 头，确保 Excel 正确识别 UTF-8）
    const exportMonthCSV = (year, month) => {
      const monthStr = String(month + 1).padStart(2, '0');
      const rows = [['日期', '患者姓名', '科室', '疾病', '治疗费用', '是否完成', '开始时间', '结束时间']];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith('schedule_')) continue;
        const m = key.match(/^schedule_(\d{4})-(\d{2})-(\d{2})_patients$/);
        if (!m || m[1] !== String(year) || m[2] !== monthStr) continue;
        const dateKey = `${m[1]}-${m[2]}-${m[3]}`;
        try {
          const arr = JSON.parse(localStorage.getItem(key) || '[]');
          arr.forEach(p => {
            const esc = (v) => {
              let s = String(v == null ? '' : v);
              // CSV 注入防护：以 = + - @ 开头的单元格加单引号前缀，防止 Excel 执行公式
              if (/^[=+\-@]/.test(s)) s = "'" + s;
              return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
            };
            rows.push([
              esc(dateKey), esc(p.name), esc(p.department), esc(p.disease || ''), esc(p.fee || ''),
              esc(p.completed ? '已完成' : '未完成'), esc(p.startTime), esc(p.endTime)
            ].join(','));
          });
        } catch (e) { /* 忽略坏数据 */ }
      }
      return '\uFEFF' + rows.join('\n');
    };
    // 触发浏览器下载文件
    const downloadFile = (filename, content, mime) => {
      const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    /* ============================================================
     * F2: 复制到明天工具函数
     * ============================================================ */
    // 计算明天的日期 key
    const getTomorrowKey = (dateKey) => {
      const d = new Date(dateKey + 'T00:00:00');
      d.setDate(d.getDate() + 1);
      return toDateKey(d);
    };

    /* ============================================================
     * F5: 数据备份/恢复工具函数
     * ============================================================ */
    const APP_VERSION = '1.1';
    const MIN_BACKUP_VERSION = '1.0';

    // 导出所有本地数据为 JSON 字符串
    const exportAllData = () => {
      const data = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('schedule_') || key === 'reminder_times' || key === 'reminder_sound_enabled')) {
          data[key] = localStorage.getItem(key);
        }
      }
      data['__export_time'] = new Date().toISOString();
      data['__app_version'] = APP_VERSION;
      data['__schema_version'] = 1;
      return JSON.stringify(data, null, 2);
    };

    // 从 JSON 字符串恢复所有数据到 localStorage，返回恢复条数
    // 校验：版本号、格式、数据完整性
    const importAllData = (jsonString) => {
      let data;
      try {
        data = JSON.parse(jsonString);
      } catch (e) {
        throw new Error('文件格式错误：不是有效的 JSON');
      }
      if (!data || typeof data !== 'object') {
        throw new Error('文件格式错误：数据结构无效');
      }
      // 版本校验
      const version = data['__app_version'];
      if (!version) {
        throw new Error('文件格式错误：缺少版本号标识，可能不是本应用的备份文件');
      }
      // 版本兼容性检查（允许同主版本）
      const majorVer = parseInt(version, 10);
      const minMajor = parseInt(MIN_BACKUP_VERSION, 10);
      if (isNaN(majorVer) || majorVer < minMajor) {
        throw new Error(`版本不兼容：备份文件版本 ${version}，需要 ${MIN_BACKUP_VERSION} 或更高`);
      }
      let count = 0;
      let invalidCount = 0;
      for (const key in data) {
        if (key.startsWith('__')) continue;
        if (key.startsWith('schedule_') || key === 'reminder_times' || key === 'reminder_sound_enabled') {
          // 对患者数据做导入前清洗（置默认值，不丢记录）
          if (key.endsWith('_patients')) {
            try {
              const arr = JSON.parse(data[key]);
              if (Array.isArray(arr)) {
                const cleaned = arr.map(sanitizePatient).filter(Boolean);
                data[key] = JSON.stringify(cleaned);
              } else {
                invalidCount++; // 非数组视为坏数据
                data[key] = '[]';
              }
            } catch (e) {
              invalidCount++; // JSON 解析失败
              data[key] = '[]';
            }
          }
          localStorage.setItem(key, data[key]);
          count++;
        }
      }
      return { count, invalidCount };
    };

    /* ============================================================
     * F3: 周视图工具函数
     * ============================================================ */
    // 获取某日期所在周的 7 天日期 key 数组（周一起始）
    const getWeekDays = (dateKey) => {
      const date = new Date(dateKey + 'T00:00:00');
      const offset = (date.getDay() + 6) % 7; // 周一起始偏移
      const monday = new Date(date);
      monday.setDate(date.getDate() - offset);
      const days = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        days.push(toDateKey(d));
      }
      return days;
    };
    // 前/后一周的日期 key
    const getPrevWeekKey = (dateKey) => {
      const d = new Date(dateKey + 'T00:00:00');
      d.setDate(d.getDate() - 7);
      return toDateKey(d);
    };
    const getNextWeekKey = (dateKey) => {
      const d = new Date(dateKey + 'T00:00:00');
      d.setDate(d.getDate() + 7);
      return toDateKey(d);
    };

    /* ============================================================
     * 组件：TimePickerDialog — 钟表盘时间选择弹窗
     * ============================================================ */
    function TimePickerDialog({ value, onChange, onClose }) {
      const init = value ? value.split(':') : ['09', '00'];
      const [hour, setHour] = useState(init[0]);
      const [rawMinute, setRawMinute] = useState(init[1] || '00');

      const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
      const center = 110;
      const radius = 80;
      const previewMinute = rawMinute === '' ? '00' : String(Math.max(0, Math.min(59, parseInt(rawMinute, 10) || 0))).padStart(2, '0');

      const handleConfirm = () => {
        const m = rawMinute === '' ? '00' : String(Math.max(0, Math.min(59, parseInt(rawMinute, 10) || 0))).padStart(2, '0');
        onChange(`${hour}:${m}`);
        onClose();
      };
      const handleClear = () => { onChange(''); onClose(); };

      // 点击盘面任意位置选最近小时
      const handleClockClick = (e) => {
        const svg = e.currentTarget;
        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        const cursorPt = pt.matrixTransform(svg.getScreenCTM().inverse());
        const dx = cursorPt.x - center;
        const dy = cursorPt.y - center;
        let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
        deg = ((deg % 360) + 360) % 360;
        const h = Math.round(deg / 15) % 24;
        setHour(String(h).padStart(2, '0'));
      };

      const dialog = (
        <div className="fixed inset-0 z-[60] flex items-center justify-center animate-fadeIn">
          <div className="absolute inset-0 bg-black/70" onClick={onClose}></div>
          <div
            className="relative z-10 bg-white rounded-3xl w-[calc(100%-32px)] max-w-sm max-h-[90dvh] overflow-y-auto shadow-2xl animate-scaleIn"
            style={{ backgroundColor: '#ffffff' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-calm-blue px-6 py-6 text-center shrink-0">
              <span className="text-5xl font-light text-white tabular-nums tracking-wider">{hour}:{previewMinute}</span>
            </div>
            <div className="p-4 flex justify-center">
              <svg viewBox="0 0 220 220" className="w-64 h-64 sm:w-72 sm:h-72" style={{ touchAction: 'manipulation' }} onClick={handleClockClick}>
                <circle cx="110" cy="110" r="80" fill="#FFFFFF" stroke="#E5E7EB" strokeWidth="1" />
                {hours.map((h) => {
                  const angle = (parseInt(h, 10) * 15 - 90) * (Math.PI / 180);
                  const x = center + radius * Math.cos(angle);
                  const y = center + radius * Math.sin(angle);
                  const selected = h === hour;
                  return (
                    <g key={h}>
                      {selected && <circle cx={x} cy={y} r="18" fill="#3B82F6" />}
                      <text x={x} y={y} fill={selected ? '#ffffff' : '#374151'} fontSize="13" fontWeight={selected ? 600 : 400} textAnchor="middle" dominantBaseline="middle" className="pointer-events-none select-none">{parseInt(h, 10)}</text>
                    </g>
                  );
                })}
                {hour && (
                  <line x1="110" y1="110" x2={center + radius * Math.cos((parseInt(hour, 10) * 15 - 90) * (Math.PI / 180))} y2={center + radius * Math.sin((parseInt(hour, 10) * 15 - 90) * (Math.PI / 180))} stroke="#3B82F6" strokeWidth="2" strokeLinecap="round" className="pointer-events-none" />
                )}
                <circle cx="110" cy="110" r="4" fill="#3B82F6" className="pointer-events-none" />
              </svg>
            </div>
            <div className="px-6 pb-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm text-gray-500">分钟</span>
                <input type="number" inputMode="numeric" min="0" max="59" value={rawMinute} onChange={(e) => setRawMinute(e.target.value)} className="w-20 px-2 py-1.5 border border-gray-300 rounded-lg text-center text-sm font-medium focus:outline-none focus:ring-2 focus:ring-calm-blue" />
                <div className="flex gap-1 ml-auto">
                  {['00', '15', '30', '45'].map((q) => (
                    <button key={q} type="button" onClick={() => setRawMinute(q)} className="px-2 py-1 text-xs rounded-full border border-gray-200 text-gray-600 hover:bg-calm-blue-light hover:border-calm-blue transition">{q}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="px-4 py-3 flex items-center justify-between border-t border-gray-100">
              <button type="button" onClick={handleClear} className="px-3 py-2 text-sm text-calm-blue font-medium hover:bg-gray-50 rounded-lg transition">清除</button>
              <div className="flex gap-2">
                <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition">取消</button>
                <button type="button" onClick={handleConfirm} className="px-4 py-2 text-sm bg-calm-blue text-white rounded-lg hover:bg-calm-blue-dark transition">设置</button>
              </div>
            </div>
          </div>
        </div>
      );
      return ReactDOM.createPortal(dialog, document.body);
    }


    /* ============================================================
     * 组件：TimePicker — 触发框
     * ============================================================ */
    function TimePicker({ value, onChange, error }) {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)} className={`w-full flex items-center justify-between px-3 py-2.5 border rounded-lg text-sm bg-white transition ${error ? 'border-red-400 bg-red-50' : 'border-gray-300 hover:border-calm-blue'}`}>
            <span className={`${value ? 'text-gray-800 font-medium' : 'text-gray-400'}`}>{value || '请选择时间'}</span>
            <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
          </button>
          {open && <TimePickerDialog value={value} onChange={(v) => onChange(v)} onClose={() => setOpen(false)} />}
        </div>
      );
    }


    /* ============================================================
     * 组件：GenderSelect — 性别按钮式单选
     * ============================================================ */
    function GenderSelect({ value, onChange }) {
      const options = [{ key: '男', label: '男' }, { key: '女', label: '女' }, { key: '未指定', label: '未' }];
      return (
        <div className="flex gap-2">
          {options.map((opt) => (
            <button key={opt.key} type="button" onClick={() => onChange(opt.key)} className={`flex-1 py-2 rounded-lg border text-sm font-medium transition ${value === opt.key ? 'bg-calm-blue text-white border-calm-blue shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-calm-blue'}`}>{opt.label}</button>
          ))}
        </div>
      );
    }


    /* ============================================================
     * 组件：PatientFormModal — 添加 / 编辑 患者弹窗
     * mode='add' 新增模式（生成新ID）；mode='edit' 编辑模式（保持原ID）
     * ============================================================ */
    function PatientFormModal({ mode, initial, onAdd, onEdit, onClose }) {
      // 新增模式字段为空；编辑模式预填已有信息
      const [name, setName] = useState(initial?.name || '');
      const [startTime, setStartTime] = useState(initial?.startTime || '');
      const [endTime, setEndTime] = useState(initial?.endTime || '');
      const [gender, setGender] = useState(initial?.gender || '未指定');
      const [age, setAge] = useState(initial?.age != null ? String(initial.age) : '');
      const [department, setDepartment] = useState(initial?.department || '');
      const [fee, setFee] = useState(initial?.fee != null ? String(initial.fee) : '');
      const [disease, setDisease] = useState(initial?.disease || ''); // 患者疾病（选填）
      const [notes, setNotes] = useState(initial?.notes || '');
      const [errors, setErrors] = useState({});

      const isEdit = mode === 'edit';

      const handleOverlayClick = (e) => { if (e.target === e.currentTarget) onClose(); };

      const validate = () => {
        const errs = {};
        if (!name.trim()) errs.name = '请输入患者姓名';
        if (!startTime) errs.startTime = '请选择开始时间';
        if (!endTime) errs.endTime = '请选择结束时间';
        if (startTime && endTime && startTime >= endTime) errs.time = '结束时间须晚于开始时间';
        // 提交侧强校验：与 sanitizePatient/清洗逻辑对齐，避免"存得进、读不出"
        const ageNum = age === '' ? null : Number(age);
        if (ageNum != null && (!Number.isInteger(ageNum) || ageNum < 0 || ageNum > 150)) errs.age = '年龄需为 0-150 之间的整数';
        const feeNum = fee === '' ? null : Number(fee);
        if (feeNum != null && (!Number.isFinite(feeNum) || feeNum < 0)) errs.fee = '费用需为非负数字';
        return errs;
      };

      const handleSubmit = (e) => {
        e.preventDefault();
        const errs = validate();
        if (Object.keys(errs).length > 0) { setErrors(errs); return; }
        const data = {
          // 编辑模式保持原ID；新增模式生成新ID —— 保证流水和历史记录不断
          id: isEdit ? initial.id : genId(),
          name: name.trim(),
          startTime, endTime, gender,
          age: age === '' ? null : parseInt(age, 10), // 0 岁合法，空才置 null
          department: department.trim(),
          fee: fee === '' ? null : Math.round(Number(fee) * 100) / 100, // 保留 0 元，限两位小数
          disease: disease.trim(), // 患者疾病（选填）
          notes: notes.trim(),
          // 编辑模式保持原 completed 状态，新增模式默认未完成
          completed: isEdit ? (initial.completed || false) : false,
          createdAt: isEdit ? (initial.createdAt || Date.now()) : Date.now(),
        };
        if (isEdit) {
          onEdit(data); // 更新已有患者
        } else {
          onAdd(data); // 新增患者
        }
        onClose();
      };

      const modal = (
        <div className="fixed inset-0 z-50 flex items-center justify-center animate-fadeIn" onClick={handleOverlayClick}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm"></div>
          <div className="modal-panel relative">
            <div className="px-6 pt-6 pb-3 flex items-center justify-between">
              <h3 className="text-lg font-bold text-gray-800">{isEdit ? '✏️ 编辑患者信息' : '添加患者安排'}</h3>
              <button onClick={onClose} className="text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg p-1 transition" aria-label="关闭">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-4">
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1.5">患者姓名 <span className="text-red-500">*</span></label>
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="如：张伟" autoFocus className={`w-full px-3 py-2.5 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-calm-blue transition ${errors.name ? 'border-red-400 bg-red-50' : 'border-gray-300'}`} />
                {errors.name && <p className="text-xs text-red-500 mt-1">{errors.name}</p>}
              </div>
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div>
                  <label className="block text-xs text-gray-500 mb-1.5">开始时间 <span className="text-red-500">*</span></label>
                  <TimePicker value={startTime} onChange={setStartTime} error={errors.startTime} />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1.5">结束时间 <span className="text-red-500">*</span></label>
                  <TimePicker value={endTime} onChange={setEndTime} error={errors.endTime} />
                </div>
              </div>
              {errors.time && <p className="text-xs text-red-500 mb-3">{errors.time}</p>}
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div>
                  <label className="block text-xs text-gray-500 mb-1.5">性别</label>
                  <GenderSelect value={gender} onChange={setGender} />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1.5">年龄</label>
                  <input type="number" value={age} onChange={(e) => setAge(e.target.value)} placeholder="如：58" min="0" max="150" className={`w-full px-3 py-2.5 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-calm-blue transition ${errors.age ? 'border-red-400 bg-red-50' : 'border-gray-300'}`} />
                  {errors.age && <p className="text-xs text-red-500 mt-1">{errors.age}</p>}
                </div>
              </div>
              {/* 科室 + 治疗费用 同一行 */}
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div>
                  <label className="block text-xs text-gray-500 mb-1.5">科室</label>
                  <input type="text" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="如：PT、OT、骨科" className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-calm-blue transition" />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1.5">治疗费用</label>
                  <div className="relative">
                    <input type="number" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="单次治疗费" min="0" className={`w-full pl-3 pr-8 py-2.5 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-calm-blue transition ${errors.fee ? 'border-red-400 bg-red-50' : 'border-gray-300'}`} />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">元</span>
                  </div>
                  {errors.fee && <p className="text-xs text-red-500 mt-1">{errors.fee}</p>}
                </div>
              </div>
              {/* 患者疾病（选填，放在科室下方、注意事项上方） */}
              <div className="mb-4">
                <label className="block text-xs text-gray-500 mb-1.5">患者疾病 <span className="text-gray-400">选填</span></label>
                <input type="text" value={disease} onChange={(e) => setDisease(e.target.value)} placeholder="如：脑卒中后遗症、腰椎间盘突出、膝关节置换术后等" className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-calm-blue transition" />
              </div>
              <div className="mb-2">
                <label className="block text-xs text-gray-500 mb-1.5">注意事项 <span className="text-gray-400">选填</span></label>
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="如：对乳胶过敏、需家属陪同" rows="2" className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-calm-blue transition resize-none" />
              </div>
            </form>
            <div className="px-6 py-4 border-t border-gray-100 flex gap-3">
              <button onClick={onClose} className="flex-1 py-3 bg-gray-100 text-gray-700 rounded-lg font-medium text-sm hover:bg-gray-200 transition">取消</button>
              <button onClick={handleSubmit} className={`flex-1 py-3 text-white rounded-lg font-medium text-sm transition shadow-sm ${isEdit ? 'bg-calm-blue-dark hover:bg-blue-900' : 'bg-calm-blue hover:bg-calm-blue-dark'}`}>{isEdit ? '保存修改' : '添加患者'}</button>
            </div>
          </div>
        </div>
      );
      return ReactDOM.createPortal(modal, document.body);
    }


    /* ============================================================
     * 组件：PatientItem — 单条患者记录（新增 fee 标签 + 点击编辑）
     * 点击卡片任意区域（除复选框、删除按钮外）→ 打开编辑表单
     * 悬停时右上角显示铅笔图标提示可编辑
     * ============================================================ */
    function PatientItem({ patient, onToggle, onDelete, onEdit }) {
      const [showConfirmDelete, setShowConfirmDelete] = useState(false);

      const handleToggle = (e) => { e.stopPropagation(); onToggle(patient.id); };
      const handleDelete = (e) => { e.stopPropagation(); setShowConfirmDelete(true); };
      const handleCardClick = () => { onEdit(patient); };

      const confirmDelete = () => {
        setShowConfirmDelete(false);
        onDelete(patient.id);
      };

      return (
        <div
          onClick={handleCardClick}
          className={`group relative flex items-start gap-3 p-4 pr-10 rounded-lg border cursor-pointer transition ${patient.completed ? 'bg-gray-100 border-gray-200' : 'bg-white border-calm-blue-50 hover:shadow-md hover:border-calm-blue'}`}
        >
          {/* 悬停铅笔提示（右上角） */}
          <span className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity text-gray-400 hover:text-calm-blue" title="点击编辑">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
          </span>
          <button onClick={handleToggle} className={`mt-0.5 flex-shrink-0 w-6 h-6 rounded-md border-2 flex items-center justify-center transition ${patient.completed ? 'bg-green-500 border-green-500 text-white' : 'border-gray-300 hover:border-calm-blue'}`} aria-label={patient.completed ? '取消完成' : '标记完成'}>
            {patient.completed && (<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" /></svg>)}
          </button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className={`text-sm font-bold text-calm-blue-dark ${patient.completed ? 'completed-text' : ''}`}>{patient.startTime} - {patient.endTime}</span>
              <span className={`text-base font-semibold text-gray-800 ${patient.completed ? 'completed-text' : ''}`}>{patient.name}</span>
              {patient.department && (<span className="px-2 py-0.5 text-xs bg-calm-blue-light text-calm-blue-dark rounded-full font-medium">{patient.department}{patient.disease ? ' ｜ ' + patient.disease : ''}</span>)}
              {!patient.department && patient.disease && (<span className="px-2 py-0.5 text-xs bg-purple-50 text-purple-700 rounded-full font-medium">{patient.disease}</span>)}
              {patient.fee != null && patient.fee !== '' && (
                <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${patient.completed ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>¥{patient.fee}</span>
              )}
              {patient.completed && (<span className="px-2 py-0.5 text-xs bg-green-100 text-green-700 rounded-full font-medium">已完成</span>)}
            </div>
            {(patient.gender !== '未指定' || patient.age) && (
              <div className={`text-xs text-gray-500 mb-1 ${patient.completed ? 'completed-text' : ''}`}>
                {patient.gender !== '未指定' && <span className="mr-3">性别：{patient.gender}</span>}
                {patient.age && <span>年龄：{patient.age} 岁</span>}
              </div>
            )}
            {patient.notes && (
              <div className={`text-xs text-gray-600 mt-1 bg-amber-50 px-2 py-1 rounded ${patient.completed ? 'completed-text' : ''}`}>
                <span className="font-medium">⚠ 注意：</span>{patient.notes}
              </div>
            )}
          </div>
          <button onClick={handleDelete} className="flex-shrink-0 p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition" aria-label="删除" title="删除此条记录">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
          </button>
          {showConfirmDelete && (
            <ConfirmModal
              title="删除患者记录"
              message={`确定要删除患者「${patient.name}」的记录吗？此操作不可恢复。`}
              confirmText="删除"
              onConfirm={confirmDelete}
              onClose={() => setShowConfirmDelete(false)}
            />
          )}
        </div>
      );
    }


    /* ============================================================
     * 组件：ConfirmModal — 通用确认弹窗
     * 用于"全部完成"等需要二次确认的批量操作
     * ============================================================ */
    function ConfirmModal({ title, message, confirmText, onConfirm, onClose }) {
      const modal = (
        <div className="fixed inset-0 z-[55] flex items-center justify-center animate-fadeIn" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm"></div>
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm mx-4 animate-scaleIn overflow-hidden">
            <div className="px-6 pt-6 pb-4">
              <h3 className="text-lg font-bold text-gray-800">{title}</h3>
              <p className="text-sm text-gray-500 mt-2">{message}</p>
            </div>
            <div className="px-6 py-4 border-t border-gray-100 flex gap-3">
              <button onClick={onClose} className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-lg font-medium text-sm hover:bg-gray-200 transition">取消</button>
              <button onClick={onConfirm} className="flex-1 py-2.5 bg-calm-blue text-white rounded-lg font-medium text-sm hover:bg-calm-blue-dark transition shadow-sm">{confirmText}</button>
            </div>
          </div>
        </div>
      );
      return ReactDOM.createPortal(modal, document.body);
    }


    /* ============================================================
     * 组件：DailyRevenueBar — 当日流水统计栏
     * ============================================================ */
    function DailyRevenueBar({ patients }) {
      const total = calcDailyRevenue(patients);
      const allDone = patients.length > 0 && patients.every(p => p.completed);
      if (patients.length === 0) return null;

      if (allDone) {
        return (
          <div className="mt-4 px-4 py-3 bg-green-50 border border-green-200 rounded-lg text-center">
            <span className="text-green-700 font-semibold">✅ 本日全部完成！今日流水合计：¥{formatMoney(total)} 元</span>
          </div>
        );
      }
      return (
        <div className="mt-4 px-4 py-3 bg-calm-blue-light border border-calm-blue-50 rounded-lg text-center">
          <span className="text-calm-blue-dark font-semibold">💰 今日已完成流水合计：¥{formatMoney(total)} 元</span>
        </div>
      );
    }


    /* ============================================================
     * 组件：PatientSchedule — 今日患者日程模块
     * 新增：点击患者卡片编辑、「全部完成」按钮
     * ============================================================ */
    function PatientSchedule({ patients, onAdd, onToggle, onDelete, onEdit, selectedDate, onExportCSV, onCopyToTomorrow }) {
      const [showForm, setShowForm] = useState(false);       // 新增表单
      const [editingPatient, setEditingPatient] = useState(null); // 编辑表单（预填数据）
      const [showCompleteConfirm, setShowCompleteConfirm] = useState(false); // 全部完成确认框
      const sortedPatients = useMemo(() => [...patients].sort((a, b) => a.startTime.localeCompare(b.startTime)), [patients]);
      const stats = useMemo(() => {
        const total = patients.length;
        const done = patients.filter(p => p.completed).length;
        return { total, done, pending: total - done };
      }, [patients]);

      const isToday = selectedDate === getTodayKey();

      // 「全部完成」是否可用：有未完成患者
      const canCompleteAll = stats.pending > 0;

      const handleCompleteAllClick = () => {
        if (stats.total === 0) return; // 无患者不响应
        if (!canCompleteAll) return;   // 已全部完成不响应
        setShowCompleteConfirm(true);
      };

      const handleConfirmCompleteAll = () => {
        // 批量标记所有未完成患者为已完成
        patients.forEach(p => { if (!p.completed) onToggle(p.id); });
        setShowCompleteConfirm(false);
      };

      // 点击编辑 → 打开编辑表单（预填该患者数据）
      const handleEditPatient = (patient) => { setEditingPatient(patient); };

      return (
        <section className="bg-white/70 backdrop-blur-sm rounded-2xl shadow-lg p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                <span className="flex items-center justify-center w-9 h-9 bg-calm-blue text-white rounded-lg">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                </span>
                {isToday ? '今日患者治疗日程' : '当日日程'}
              </h2>
              {!isToday && <p className="text-xs text-gray-500 mt-1 ml-11">{formatDateCN(selectedDate)}</p>}
            </div>
            <div className="flex items-center gap-2">
              <div className="hidden sm:flex items-center gap-2 text-sm">
                <span className="px-3 py-1 bg-calm-blue-light text-calm-blue-dark rounded-full font-medium">共 {stats.total} 项</span>
                <span className="px-3 py-1 bg-green-100 text-green-700 rounded-full font-medium">已完成 {stats.done}</span>
                {stats.pending > 0 && <span className="px-3 py-1 bg-amber-100 text-amber-700 rounded-full font-medium">待治疗 {stats.pending}</span>}
              </div>
              {/* 导出 CSV 按钮 */}
              <button
                onClick={() => onExportCSV && onExportCSV()}
                title="导出本月流水 CSV"
                className="flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-calm-blue-dark bg-calm-blue-light hover:bg-calm-blue hover:text-white rounded-lg transition border border-calm-blue-50"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 17v-6h6v6m-6 0h6m-6 0H7m10 0h2M5 7h14M5 7V5a2 2 0 012-2h10a2 2 0 012 2v2M5 7v14a2 2 0 002 2h10a2 2 0 002-2V7" /></svg>
                <span className="hidden xl:inline">CSV</span>
              </button>
              {/* 复制到明天按钮（有患者时显示） */}
              {stats.total > 0 && (
                <button
                  onClick={() => onCopyToTomorrow && onCopyToTomorrow(selectedDate, stats.total)}
                  title="将当日所有患者复制到明天"
                  className="flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-calm-blue-dark bg-calm-blue-light hover:bg-calm-blue hover:text-white rounded-lg transition border border-calm-blue-50"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                  <span className="hidden xl:inline">复制明天</span>
                </button>
              )}
              {/* 全部完成按钮 */}
              <button
                onClick={handleCompleteAllClick}
                disabled={stats.total === 0 || !canCompleteAll}
                title={stats.total === 0 ? '今日暂无患者' : !canCompleteAll ? '已全部完成，无需操作' : '将所有未完成患者标记为已完成'}
                className={`flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium transition border ${canCompleteAll ? 'bg-calm-blue-light text-calm-blue-dark border-calm-blue-50 hover:bg-calm-blue hover:text-white hover:border-calm-blue' : 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed'}`}
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" /></svg>
                全部完成
              </button>
              <button onClick={() => setShowForm(true)} className="btn-add-pulse flex items-center justify-center w-10 h-10 bg-calm-blue text-white rounded-full shadow-md hover:bg-calm-blue-dark hover:scale-110 active:scale-95 transition" title="添加患者" aria-label="添加患者">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" /></svg>
              </button>
            </div>
          </div>
          <div className="flex sm:hidden items-center gap-2 text-sm mb-4">
            <span className="px-3 py-1 bg-calm-blue-light text-calm-blue-dark rounded-full font-medium">共 {stats.total} 项</span>
            <span className="px-3 py-1 bg-green-100 text-green-700 rounded-full font-medium">已完成 {stats.done}</span>
            {stats.pending > 0 && <span className="px-3 py-1 bg-amber-100 text-amber-700 rounded-full font-medium">待治疗 {stats.pending}</span>}
          </div>

          {/* 新增患者表单 */}
          {showForm && <PatientFormModal mode="add" onAdd={onAdd} onClose={() => setShowForm(false)} />}

          {/* 编辑患者表单（预填数据，保持同一ID） */}
          {editingPatient && <PatientFormModal mode="edit" initial={editingPatient} onEdit={onEdit} onClose={() => setEditingPatient(null)} />}

          <div className="space-y-3">
            {sortedPatients.length === 0 ? (
              <div className="text-center py-12 text-gray-400">
                <svg className="w-16 h-16 mx-auto mb-3 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                <p className="text-sm">暂无患者日程</p>
                <p className="text-xs mt-1">点击右上角 <span className="inline-flex items-center justify-center w-5 h-5 bg-calm-blue text-white rounded-full text-xs font-bold align-middle">+</span> 添加患者</p>
              </div>
            ) : (
              <>
                {sortedPatients.map((patient) => (<PatientItem key={patient.id} patient={patient} onToggle={onToggle} onDelete={onDelete} onEdit={handleEditPatient} />))}
                <DailyRevenueBar patients={patients} />
              </>
            )}
          </div>

          {/* 全部完成确认弹窗 */}
          {showCompleteConfirm && (
            <ConfirmModal
              title="批量完成确认"
              message={`确定将${isToday ? '今日' : '当日'}全部 ${stats.pending} 位患者的治疗标记为完成？`}
              confirmText="全部完成"
              onConfirm={handleConfirmCompleteAll}
              onClose={() => setShowCompleteConfirm(false)}
            />
          )}
        </section>
      );
    }


    /* ============================================================
     * 组件：TodoList — 待办事项
     * 新增：「全部完成」按钮
     * ============================================================ */
    function TodoList({ todos, onAdd, onToggle, onDelete }) {
      const [input, setInput] = useState('');
      const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);
      const [deleteTargetId, setDeleteTargetId] = useState(null);
      const handleAdd = (e) => {
        e.preventDefault();
        if (!input.trim()) return;
        onAdd({ id: genId(), text: input.trim(), completed: false, createdAt: Date.now() });
        setInput('');
      };
      const noteColors = ['bg-yellow-100 border-yellow-200', 'bg-green-100 border-green-200', 'bg-blue-100 border-blue-200', 'bg-pink-100 border-pink-200', 'bg-orange-100 border-orange-200'];
      const stats = useMemo(() => {
        const total = todos.length;
        const done = todos.filter(t => t.completed).length;
        return { total, done, pending: total - done };
      }, [todos]);

      // 「全部完成」是否可用：有未完成待办
      const canCompleteAll = stats.pending > 0;

      const handleCompleteAllClick = () => {
        if (stats.total === 0) return;
        if (!canCompleteAll) return;
        setShowCompleteConfirm(true);
      };
      const handleConfirmCompleteAll = () => {
        todos.forEach(t => { if (!t.completed) onToggle(t.id); });
        setShowCompleteConfirm(false);
      };

      return (
        <section className="bg-white/70 backdrop-blur-sm rounded-2xl shadow-lg p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
              <span className="flex items-center justify-center w-9 h-9 bg-calm-blue text-white rounded-lg">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
              </span>
              今日待办事项
            </h2>
            <div className="flex items-center gap-2 text-sm">
              <span className="px-3 py-1 bg-calm-blue-light text-calm-blue-dark rounded-full font-medium">共 {stats.total} 项</span>
              <span className="px-3 py-1 bg-green-100 text-green-700 rounded-full font-medium">已完成 {stats.done}</span>
              {/* 全部完成按钮 */}
              <button
                onClick={handleCompleteAllClick}
                disabled={stats.total === 0 || !canCompleteAll}
                title={stats.total === 0 ? '暂无待办' : !canCompleteAll ? '已全部完成，无需操作' : '将所有未完成待办标记为完成'}
                className={`flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-medium transition border ${canCompleteAll ? 'bg-calm-blue-light text-calm-blue-dark border-calm-blue-50 hover:bg-calm-blue hover:text-white hover:border-calm-blue' : 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed'}`}
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" /></svg>
                全部完成
              </button>
            </div>
          </div>
          <form onSubmit={handleAdd} className="flex gap-2 mb-5">
            <input type="text" value={input} onChange={(e) => setInput(e.target.value)} placeholder="输入待办事项，按回车快速添加..." className="flex-1 px-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-calm-blue transition" />
            <button type="submit" className="px-5 py-2.5 bg-calm-blue text-white rounded-lg font-medium text-sm hover:bg-calm-blue-dark transition shadow-sm flex items-center gap-1">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" /></svg>
              添加
            </button>
          </form>
          {todos.length === 0 ? (
            <div className="text-center py-12 text-gray-400">
              <svg className="w-16 h-16 mx-auto mb-3 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
              <p className="text-sm">暂无待办事项</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {todos.map((todo, index) => (
                <div key={todo.id} className={`sticky-note p-4 rounded-lg border shadow-sm flex items-start gap-3 ${noteColors[index % noteColors.length]} ${todo.completed ? 'opacity-60' : ''}`}>
                  <button onClick={() => onToggle(todo.id)} className={`mt-0.5 flex-shrink-0 w-5 h-5 rounded-md border-2 flex items-center justify-center transition ${todo.completed ? 'bg-green-500 border-green-500 text-white' : 'border-gray-400 hover:border-calm-blue bg-white/50'}`} aria-label={todo.completed ? '取消完成' : '标记完成'}>
                    {todo.completed && (<svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" /></svg>)}
                  </button>
                  <p className={`flex-1 text-sm font-medium text-gray-800 break-words ${todo.completed ? 'completed-text' : ''}`}>{todo.text}</p>
                  <button onClick={() => setDeleteTargetId(todo.id)} className="flex-shrink-0 p-1 text-gray-400 hover:text-red-500 transition" aria-label="删除">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 全部完成确认弹窗 */}
          {showCompleteConfirm && (
            <ConfirmModal
              title="批量完成确认"
              message={`确定将今日全部 ${stats.pending} 条待办标记为完成？`}
              confirmText="全部完成"
              onConfirm={handleConfirmCompleteAll}
              onClose={() => setShowCompleteConfirm(false)}
            />
          )}
          {/* 单条删除确认弹窗 */}
          {deleteTargetId && (
            <ConfirmModal
              title="删除待办"
              message="确定要删除这条待办吗？此操作不可恢复。"
              confirmText="删除"
              onConfirm={() => { const id = deleteTargetId; setDeleteTargetId(null); onDelete(id); }}
              onClose={() => setDeleteTargetId(null)}
            />
          )}
        </section>
      );
    }


    /* ============================================================
     * 组件：ReminderModal — 提醒弹窗（支持多时段）
     * data: { patients: [], todos: [] }
     * onJumpToSchedule: 跳转到今日日程处理未完成项
     * ============================================================ */
    function ReminderModal({ data, onClose, onJumpToSchedule }) {
      const { patients, todos } = data;
      const pendingPatients = patients.filter(p => !p.completed);
      const pendingTodos = todos.filter(t => !t.completed);
      const totalPending = pendingPatients.length + pendingTodos.length;

      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center animate-fadeIn">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose}></div>
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 animate-fadeInUp max-h-[80vh] flex flex-col">
            <div className="bg-gradient-to-r from-amber-500 to-orange-500 rounded-t-2xl px-6 py-4 flex items-center gap-3">
              <span className="text-3xl">⏰</span>
              <div>
                <h3 className="text-lg font-bold text-white">⏰ 提醒</h3>
                <p className="text-xs text-orange-50">当前时间 {new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · 共 {totalPending} 项未完成</p>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-4">
              {pendingPatients.length > 0 && (
                <div className="mb-4">
                  <h4 className="text-sm font-bold text-calm-blue-dark mb-2 flex items-center gap-2"><span className="w-2 h-2 bg-calm-blue rounded-full"></span>未完成患者治疗 ({pendingPatients.length})</h4>
                  <ul className="space-y-2">
                    {pendingPatients.map(p => (
                      <li key={p.id} className="flex items-center gap-2 text-sm bg-calm-blue-light px-3 py-2 rounded-lg">
                        <span className="text-calm-blue-dark font-medium">{p.startTime}-{p.endTime}</span>
                        <span className="text-gray-700">{p.name}</span>
                        {p.department && <span className="text-xs text-gray-500">· {p.department}</span>}
                        {p.disease && <span className="text-xs text-gray-500">· {p.disease}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {pendingTodos.length > 0 && (
                <div>
                  <h4 className="text-sm font-bold text-amber-600 mb-2 flex items-center gap-2"><span className="w-2 h-2 bg-amber-500 rounded-full"></span>未完成待办事项 ({pendingTodos.length})</h4>
                  <ul className="space-y-2">
                    {pendingTodos.map(t => (<li key={t.id} className="text-sm bg-amber-50 px-3 py-2 rounded-lg text-gray-700">{t.text}</li>))}
                  </ul>
                </div>
              )}
              {pendingPatients.length === 0 && pendingTodos.length === 0 && (
                <div className="text-center py-8">
                  <span className="text-5xl">✅</span>
                  <p className="text-gray-600 mt-3 font-medium">所有任务已完成！</p>
                  <p className="text-sm text-gray-400 mt-1">辛苦了，今日工作圆满结束</p>
                </div>
              )}
            </div>
            {/* 双按钮：我知道了 + 跳转处理 */}
            <div className="px-6 py-4 border-t border-gray-100 flex gap-3">
              <button onClick={onClose} className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-lg font-medium text-sm hover:bg-gray-200 transition">我知道了</button>
              {totalPending > 0 && (
                <button onClick={onJumpToSchedule} className="flex-1 py-2.5 bg-calm-blue text-white rounded-lg font-medium text-sm hover:bg-calm-blue-dark transition shadow-sm">跳转处理</button>
              )}
            </div>
          </div>
        </div>
      );
    }


    /* ============================================================
     * 组件：ReminderSettingsModal — 提醒时间设置面板
     * 支持多时段提醒时间的添加/删除/启用禁用
     * ============================================================ */
    function ReminderSettingsModal({ reminderTimes, currentTime, todayTriggeredCount, todayPendingCount, onSave, onClose, onTestReminder, soundEnabled, onSoundToggle }) {
      // 工作副本：只在「保存并关闭」时才提交到父组件
      const [localTimes, setLocalTimes] = useState(() => [...reminderTimes]);
      const [showAddRow, setShowAddRow] = useState(false);
      const [newTimeValue, setNewTimeValue] = useState('12:00');
      const [dupError, setDupError] = useState('');

      // 切换某条提醒时间的启用/禁用
      const handleToggle = (idx) => {
        setLocalTimes(prev => prev.map((item, i) => i === idx ? { ...item, enabled: !item.enabled } : item));
      };

      // 删除某条提醒时间
      const handleDelete = (idx) => {
        if (localTimes.length <= 1) return; // 至少保留 1 条
        setLocalTimes(prev => prev.filter((_, i) => i !== idx));
      };

      // 确认添加新提醒时间
      const handleConfirmAdd = () => {
        setDupError('');
        const time = newTimeValue;
        // 校验重复
        if (localTimes.some(item => item.time === time)) {
          setDupError('该时间已存在');
          return;
        }
        // 校验上限
        if (localTimes.length >= 10) {
          setDupError('最多添加 10 个提醒时间');
          return;
        }
        setLocalTimes(prev => [...prev, { time, enabled: true }]);
        setShowAddRow(false);
        setNewTimeValue('12:00');
      };

      // 按时间升序排列显示
      const sortedTimes = [...localTimes].sort((a, b) => a.time.localeCompare(b.time));

      const modal = (
        <div className="fixed inset-0 z-[55] flex items-center justify-center animate-fadeIn" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm"></div>
          <div className="modal-panel relative">
            {/* Header */}
            <div className="px-6 pt-6 pb-3 flex items-center justify-between border-b border-gray-100">
              <h3 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                <span className="text-xl">⏰</span> 每日提醒设置
              </h3>
              <button onClick={onClose} className="text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg p-1 transition" aria-label="关闭">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4">
              {/* 信息区 */}
              <div className="bg-calm-blue-light rounded-lg p-3 mb-4 flex items-center justify-around text-center">
                <div>
                  <p className="text-xs text-gray-500 mb-1">当前时间</p>
                  <p className="text-sm font-bold text-calm-blue-dark">{currentTime || '--:--'}</p>
                </div>
                <div className="w-px h-8 bg-gray-200"></div>
                <div>
                  <p className="text-xs text-gray-500 mb-1">今日已触发</p>
                  <p className="text-sm font-bold text-calm-blue-dark">{todayTriggeredCount} 次</p>
                </div>
                <div className="w-px h-8 bg-gray-200"></div>
                <div>
                  <p className="text-xs text-gray-500 mb-1">今日待处理</p>
                  <p className="text-sm font-bold text-amber-600">{todayPendingCount} 项</p>
                </div>
              </div>

              {/* 时间列表 */}
              <div className="space-y-2 mb-4">
                {sortedTimes.map((item, idx) => (
                  <div key={item.time} className="flex items-center gap-2 p-3 bg-gray-50 rounded-lg border border-gray-100">
                    {/* 序号 */}
                    <span className="flex-shrink-0 w-6 h-6 bg-calm-blue-light text-calm-blue-dark rounded-full flex items-center justify-center text-xs font-bold">{idx + 1}</span>
                    {/* 时间显示 */}
                    <span className="flex items-center gap-1 text-sm font-semibold text-gray-700">
                      <span>🕐</span>
                      {item.time}
                    </span>
                    <span className="flex-1"></span>
                    {/* 启用/禁用开关 */}
                    <button
                      onClick={() => handleToggle(localTimes.indexOf(item))}
                      className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition border ${item.enabled ? 'bg-green-100 text-green-700 border-green-200 hover:bg-green-200' : 'bg-gray-100 text-gray-500 border-gray-200 hover:bg-gray-200'}`}
                    >
                      {item.enabled ? '✅ 已启用' : '⏸ 已禁用'}
                    </button>
                    {/* 删除按钮 */}
                    <button
                      onClick={() => handleDelete(localTimes.indexOf(item))}
                      disabled={localTimes.length <= 1}
                      className="flex-shrink-0 p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed"
                      title={localTimes.length <= 1 ? '至少保留 1 个提醒时间' : '删除此提醒时间'}
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                    </button>
                  </div>
                ))}
              </div>

              {/* 添加提醒时间区 */}
              {!showAddRow ? (
                <button
                  onClick={() => setShowAddRow(true)}
                  disabled={localTimes.length >= 10}
                  className="w-full py-2.5 border-2 border-dashed border-calm-blue-50 text-calm-blue text-sm font-medium rounded-lg hover:border-calm-blue hover:bg-calm-blue-light transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  ➕ 添加提醒时间 {localTimes.length >= 10 && '（已达上限 10 个）'}
                </button>
              ) : (
                <div className="p-3 bg-calm-blue-light rounded-lg border border-calm-blue-50 animate-fadeIn">
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-600">选择时间：</span>
                    <input
                      type="time"
                      value={newTimeValue}
                      onChange={(e) => { setNewTimeValue(e.target.value); setDupError(''); }}
                      className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-calm-blue"
                    />
                    <span className="flex-1"></span>
                    <button onClick={handleConfirmAdd} className="px-3 py-2 bg-calm-blue text-white rounded-lg text-sm font-medium hover:bg-calm-blue-dark transition">确认添加</button>
                    <button onClick={() => { setShowAddRow(false); setDupError(''); }} className="px-3 py-2 bg-gray-100 text-gray-600 rounded-lg text-sm hover:bg-gray-200 transition">取消</button>
                  </div>
                  {dupError && <p className="text-xs text-red-500 mt-2">{dupError}</p>}
                </div>
              )}
            </div>

            {/* 提醒声音开关 */}
            <div className="px-6 py-4 border-t border-gray-100">
              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg border border-gray-100">
                <div className="flex items-center gap-2">
                  <span className="text-lg">{soundEnabled ? '🔊' : '🔇'}</span>
                  <div>
                    <p className="text-sm font-medium text-gray-700">提醒声音</p>
                    <p className="text-xs text-gray-500">提醒触发时播放蜂鸣声</p>
                  </div>
                </div>
                <button
                  onClick={() => onSoundToggle && onSoundToggle(!soundEnabled)}
                  className={`relative w-12 h-6 rounded-full transition ${soundEnabled ? 'bg-calm-blue' : 'bg-gray-300'}`}
                >
                  <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${soundEnabled ? 'translate-x-6' : 'translate-x-0.5'}`} />
                </button>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-gray-100 flex gap-3">
              <button onClick={onTestReminder} className="flex items-center gap-1 px-4 py-2.5 bg-amber-50 text-amber-600 border border-amber-200 rounded-lg text-sm font-medium hover:bg-amber-100 transition">
                🧪 测试提醒
              </button>
              <span className="flex-1"></span>
              <button onClick={() => { onSave(localTimes); onClose(); }} className="px-6 py-2.5 bg-calm-blue text-white rounded-lg text-sm font-medium hover:bg-calm-blue-dark transition shadow-sm">
                保存并关闭
              </button>
            </div>
          </div>
        </div>
      );
      return ReactDOM.createPortal(modal, document.body);
    }


    /* ============================================================
     * 组件：MonthlyRevenuePanel — 月度流水面板（本月 / 上月）
     * ============================================================ */
    function MonthlyRevenuePanel({ refreshTrigger }) {
      const [monthly, setMonthly] = useState({});

      useEffect(() => {
        // refreshTrigger 变化时重新扫描
        setMonthly(scanMonthlyRevenue());
      }, [refreshTrigger]);

      const now = new Date();
      const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastMonth = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;

      return (
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-md p-4 mb-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-gradient-to-br from-calm-blue-light to-white border border-calm-blue-50 rounded-xl p-4 text-center">
              <div className="text-xs text-calm-blue-dark font-medium mb-1">📊 本月流水</div>
              <div className="text-2xl font-bold text-calm-blue-dark tabular-nums">¥{formatMoney(monthly[thisMonth] || 0)}</div>
            </div>
            <div className="bg-gradient-to-br from-gray-50 to-white border border-gray-200 rounded-xl p-4 text-center">
              <div className="text-xs text-gray-500 font-medium mb-1">📈 上月流水</div>
              <div className="text-2xl font-bold text-gray-600 tabular-nums">¥{formatMoney(monthly[lastMonth] || 0)}</div>
            </div>
          </div>
        </div>
      );
    }


    /* ============================================================
     * 组件：TabNav — 今日日程 / 日历 切换
     * ============================================================ */
    function TabNav({ active, onChange }) {
      const tabs = [
        { key: 'schedule', label: '📋 今日日程' },
        { key: 'calendar', label: '📅 日历' },
      ];
      return (
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm p-1.5 mb-4 flex gap-1">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => onChange(tab.key)}
              className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition ${active === tab.key ? 'bg-calm-blue text-white shadow-sm' : 'text-gray-600 hover:bg-calm-blue-light'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      );
    }


    /* ============================================================
     * 组件：DateSelector — 日程视图顶部日期选择器
     * ============================================================ */
    function DateSelector({ selectedDate, onChange }) {
      const isToday = selectedDate === getTodayKey();
      const goPrev = () => {
        const d = new Date(selectedDate + 'T00:00:00');
        d.setDate(d.getDate() - 1);
        onChange(toDateKey(d));
      };
      const goNext = () => {
        const d = new Date(selectedDate + 'T00:00:00');
        d.setDate(d.getDate() + 1);
        onChange(toDateKey(d));
      };
      const goToday = () => onChange(getTodayKey());

      return (
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm p-3 mb-4 flex items-center justify-between">
          <button onClick={goPrev} className="p-2 text-gray-500 hover:text-calm-blue hover:bg-calm-blue-light rounded-lg transition" aria-label="前一天">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" /></svg>
          </button>
          <div className="text-center">
            <div className="text-sm font-semibold text-gray-800">{formatDateCN(selectedDate)}</div>
            {!isToday && <button onClick={goToday} className="text-xs text-calm-blue hover:underline mt-0.5">回到今天</button>}
          </div>
          <button onClick={goNext} className="p-2 text-gray-500 hover:text-calm-blue hover:bg-calm-blue-light rounded-lg transition" aria-label="后一天">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" /></svg>
          </button>
        </div>
      );
    }


    /* ============================================================
     * 组件：DayPreviewModal — 日历点日期弹出当天预览（只读）
     * ============================================================ */
    function DayPreviewModal({ dateKey, onClose, onGoEdit }) {
      const [patients, setPatients] = useState([]);
      const [todos, setTodos] = useState([]);

      useEffect(() => {
        try {
          const p = localStorage.getItem(getStorageKey(dateKey, 'patients'));
          const t = localStorage.getItem(getStorageKey(dateKey, 'todos'));
          setPatients(p ? JSON.parse(p) : []);
          setTodos(t ? JSON.parse(t) : []);
        } catch (e) { setPatients([]); setTodos([]); }
      }, [dateKey]);

      const revenue = calcDailyRevenue(patients);
      const sortedPatients = [...patients].sort((a, b) => a.startTime.localeCompare(b.startTime));

      const modal = (
        <div className="fixed inset-0 z-50 flex items-center justify-center animate-fadeIn" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm"></div>
          <div className="modal-panel relative">
            <div className="px-6 pt-6 pb-3 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-gray-800">📅 当日预览</h3>
                <p className="text-xs text-gray-500 mt-0.5">{formatDateCN(dateKey)}</p>
              </div>
              <button onClick={onClose} className="text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg p-1 transition" aria-label="关闭">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-4">
              {/* 流水摘要 */}
              <div className="mb-4 px-4 py-3 bg-calm-blue-light border border-calm-blue-50 rounded-lg flex items-center justify-between">
                <span className="text-sm text-calm-blue-dark font-medium">当日流水</span>
                <span className="text-lg font-bold text-calm-blue-dark tabular-nums">¥{formatMoney(revenue)}</span>
              </div>

              {/* 患者列表（只读） */}
              <h4 className="text-sm font-semibold text-gray-700 mb-2">患者治疗（{patients.length}）</h4>
              {sortedPatients.length === 0 ? (
                <p className="text-sm text-gray-400 py-4 text-center">当天无患者记录</p>
              ) : (
                <div className="space-y-2 mb-4">
                  {sortedPatients.map(p => (
                    <div key={p.id} className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm ${p.completed ? 'bg-gray-50 border-gray-200' : 'bg-white border-calm-blue-50'}`}>
                      <span className={`w-2 h-2 rounded-full ${p.completed ? 'bg-green-400' : 'bg-amber-400'}`}></span>
                      <span className="text-gray-700 font-medium">{p.startTime}-{p.endTime}</span>
                      <span className="text-gray-800">{p.name}</span>
                      {p.department && <span className="text-xs text-gray-500">· {p.department}</span>}
                      {p.disease && <span className="text-xs text-gray-500">· {p.disease}</span>}
                      {p.fee != null && p.fee !== '' && <span className="text-xs text-amber-600">¥{p.fee}</span>}
                      {p.completed && <span className="ml-auto text-xs text-green-600">已完成</span>}
                    </div>
                  ))}
                </div>
              )}

              {/* 待办列表（只读） */}
              <h4 className="text-sm font-semibold text-gray-700 mb-2">待办事项（{todos.length}）</h4>
              {todos.length === 0 ? (
                <p className="text-sm text-gray-400 py-4 text-center">当天无待办</p>
              ) : (
                <div className="space-y-2">
                  {todos.map(t => (
                    <div key={t.id} className={`flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm ${t.completed ? 'opacity-60' : ''}`}>
                      <span className={`w-2 h-2 rounded-full ${t.completed ? 'bg-green-400' : 'bg-amber-400'}`}></span>
                      <span className={`text-gray-700 ${t.completed ? 'line-through' : ''}`}>{t.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-gray-100 flex gap-3">
              <button onClick={onClose} className="flex-1 py-3 bg-gray-100 text-gray-700 rounded-lg font-medium text-sm hover:bg-gray-200 transition">关闭</button>
              <button onClick={onGoEdit} className="flex-1 py-3 bg-calm-blue text-white rounded-lg font-medium text-sm hover:bg-calm-blue-dark transition shadow-sm">去当日编辑</button>
            </div>
          </div>
        </div>
      );
      return ReactDOM.createPortal(modal, document.body);
    }


    /* ============================================================
     * 组件：CalendarView — 日历主视图
     * ============================================================ */
    function CalendarView({ cursor, onCursorChange, refreshTrigger, onSelectDay, weekRefDate, onWeekRefDateChange }) {
      const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
      const [viewMode, setViewMode] = useState('month'); // 'month' | 'week'
      const days = useMemo(() => getCalendarDays(cursor.year, cursor.month), [cursor]);

      // 每天的状态和流水（refreshTrigger 变化时重算）
      const dayInfo = useMemo(() => {
        const info = {};
        for (let d = 1; d <= 31; d++) {
          const dateKey = `${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
          // 仅当该日期合法时处理
          const testDate = new Date(cursor.year, cursor.month, d);
          if (testDate.getMonth() !== cursor.month) break;
          info[d] = {
            status: getDayStatus(dateKey),
            revenue: getDayRevenue(dateKey),
            dateKey,
          };
        }
        return info;
      }, [cursor, refreshTrigger]);

      const goPrevMonth = () => {
        onCursorChange({ year: cursor.month === 0 ? cursor.year - 1 : cursor.year, month: (cursor.month + 11) % 12 });
      };
      const goNextMonth = () => {
        onCursorChange({ year: cursor.month === 11 ? cursor.year + 1 : cursor.year, month: (cursor.month + 1) % 12 });
      };
      const goThisMonth = () => {
        const now = new Date();
        onCursorChange({ year: now.getFullYear(), month: now.getMonth() });
      };

      const todayKey = getTodayKey();

      // 周视图数据
      const weekDays = useMemo(() => getWeekDays(weekRefDate || todayKey), [weekRefDate, refreshTrigger]);
      const weekStart = weekDays[0];
      const weekEnd = weekDays[6];
      const formatWeekRange = () => {
        const s = new Date(weekStart + 'T00:00:00');
        const e = new Date(weekEnd + 'T00:00:00');
        return `${s.getMonth() + 1}月${s.getDate()}日 - ${e.getMonth() + 1}月${e.getDate()}日`;
      };

      return (
        <section className="bg-white/70 backdrop-blur-sm rounded-2xl shadow-lg p-6">
          {/* 视图切换：月视图 / 周视图 */}
          <div className="flex justify-center mb-4">
            <div className="bg-gray-100 rounded-lg p-1 flex gap-1">
              <button onClick={() => setViewMode('month')} className={`px-4 py-1.5 rounded-md text-sm font-medium transition ${viewMode === 'month' ? 'bg-calm-blue text-white shadow-sm' : 'text-gray-600 hover:bg-calm-blue-light'}`}>月视图</button>
              <button onClick={() => setViewMode('week')} className={`px-4 py-1.5 rounded-md text-sm font-medium transition ${viewMode === 'week' ? 'bg-calm-blue text-white shadow-sm' : 'text-gray-600 hover:bg-calm-blue-light'}`}>周视图</button>
            </div>
          </div>

          {viewMode === 'month' ? (
            <>
              {/* 月份切换头部 */}
              <div className="flex items-center justify-between mb-5">
                <button onClick={goPrevMonth} className="p-2 text-gray-500 hover:text-calm-blue hover:bg-calm-blue-light rounded-lg transition" aria-label="上月">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" /></svg>
                </button>
                <div className="text-center">
                  <h2 className="text-xl font-bold text-gray-800">{cursor.year}年{cursor.month + 1}月</h2>
                  <button onClick={goThisMonth} className="text-xs text-calm-blue hover:underline mt-0.5">回到本月</button>
                </div>
                <button onClick={goNextMonth} className="p-2 text-gray-500 hover:text-calm-blue hover:bg-calm-blue-light rounded-lg transition" aria-label="下月">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" /></svg>
                </button>
              </div>

              {/* 周表头 */}
              <div className="grid grid-cols-7 gap-1 mb-2">
                {weekdays.map(w => (<div key={w} className="text-center text-xs font-medium text-gray-500 py-2">{w}</div>))}
              </div>

              {/* 日期网格 */}
              <div className="grid grid-cols-7 gap-1">
                {days.map((day, idx) => {
                  if (day === null) return <div key={idx} className="aspect-square"></div>;
                  const info = dayInfo[day] || { status: 'none', revenue: 0, dateKey: '' };
                  const isToday = info.dateKey === todayKey;
                  const dotColor = info.status === 'done' ? 'bg-green-500' : info.status === 'pending' ? 'bg-amber-500' : 'bg-gray-300';
                  return (
                    <button key={idx} onClick={() => onSelectDay(info.dateKey)} className={`aspect-square rounded-lg border p-1 flex flex-col items-center justify-start transition hover:border-calm-blue hover:shadow-sm ${isToday ? 'border-calm-blue bg-calm-blue-light' : 'border-gray-100 bg-white/50'}`}>
                      <span className={`text-sm font-medium ${isToday ? 'text-calm-blue-dark' : 'text-gray-700'}`}>{day}</span>
                      {info.revenue > 0 && (<span className="text-[10px] text-calm-blue-dark font-medium mt-0.5">¥{formatMoney(info.revenue)}</span>)}
                      <span className={`w-1.5 h-1.5 rounded-full mt-auto ${dotColor}`}></span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              {/* 周视图：导航头部 */}
              <div className="flex items-center justify-between mb-5">
                <button onClick={() => onWeekRefDateChange(getPrevWeekKey(weekRefDate || todayKey))} className="p-2 text-gray-500 hover:text-calm-blue hover:bg-calm-blue-light rounded-lg transition" aria-label="上周">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" /></svg>
                </button>
                <div className="text-center">
                  <h2 className="text-xl font-bold text-gray-800">{formatWeekRange()}</h2>
                  <button onClick={() => onWeekRefDateChange(todayKey)} className="text-xs text-calm-blue hover:underline mt-0.5">回到本周</button>
                </div>
                <button onClick={() => onWeekRefDateChange(getNextWeekKey(weekRefDate || todayKey))} className="p-2 text-gray-500 hover:text-calm-blue hover:bg-calm-blue-light rounded-lg transition" aria-label="下周">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" /></svg>
                </button>
              </div>

              {/* 周表头 */}
              <div className="grid grid-cols-7 gap-1 mb-2">
                {weekdays.map(w => (<div key={w} className="text-center text-xs font-medium text-gray-500 py-2">{w}</div>))}
              </div>

              {/* 周视图日期网格：7 天，每格独立从 localStorage 读取 */}
              <div className="grid grid-cols-7 gap-1">
                {weekDays.map((dateKey) => {
                  const status = getDayStatus(dateKey);
                  const revenue = getDayRevenue(dateKey);
                  const isToday = dateKey === todayKey;
                  const dotColor = status === 'done' ? 'bg-green-500' : status === 'pending' ? 'bg-amber-500' : 'bg-gray-300';
                  const dayNum = new Date(dateKey + 'T00:00:00').getDate();
                  return (
                    <button key={dateKey} onClick={() => onSelectDay(dateKey)} className={`aspect-square rounded-lg border p-1 flex flex-col items-center justify-start transition hover:border-calm-blue hover:shadow-sm ${isToday ? 'border-calm-blue bg-calm-blue-light' : 'border-gray-100 bg-white/50'}`}>
                      <span className={`text-sm font-medium ${isToday ? 'text-calm-blue-dark' : 'text-gray-700'}`}>{dayNum}</span>
                      {revenue > 0 && (<span className="text-[10px] text-calm-blue-dark font-medium mt-0.5">¥{formatMoney(revenue)}</span>)}
                      <span className={`w-1.5 h-1.5 rounded-full mt-auto ${dotColor}`}></span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* 图例 */}
          <div className="flex items-center justify-center gap-4 mt-5 text-xs text-gray-500">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500"></span>有未完成</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-green-500"></span>全部完成</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-gray-300"></span>无记录</span>
          </div>
        </section>
      );
    }


    /* ============================================================
     * 组件：Toast — 轻量提示条（自动消失）
     * ============================================================ */
    function Toast({ message, onClose, duration = 2500 }) {
      useEffect(() => {
        const timer = setTimeout(onClose, duration);
        return () => clearTimeout(timer);
      }, [duration, onClose]);
      const toast = (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[70] animate-slideUpFade">
          <div className="bg-green-600 text-white px-5 py-2.5 rounded-full shadow-lg text-sm font-medium flex items-center gap-2">
            <span>✅</span>
            {message}
          </div>
        </div>
      );
      return ReactDOM.createPortal(toast, document.body);
    }


    /* ============================================================
     * 组件：DataSyncButtons — 数据备份/恢复按钮组
     * ============================================================ */
    function DataSyncButtons({ onBackup, onRestore }) {
      const fileInputRef = useRef(null);
      return (
        <div className="flex items-center gap-1">
          <button
            onClick={onBackup}
            className="flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-calm-blue-dark bg-calm-blue-light hover:bg-calm-blue-50 rounded-lg transition"
            title="导出全部数据为 JSON 文件"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
            <span className="hidden lg:inline">备份</span>
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-calm-blue-dark bg-calm-blue-light hover:bg-calm-blue-50 rounded-lg transition"
            title="从 JSON 文件恢复数据"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
            <span className="hidden lg:inline">恢复</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onRestore(file);
              e.target.value = ''; // 重置以便重复选同一文件
            }}
          />
        </div>
      );
    }


    /* ============================================================
     * 组件：PWAInstallBanner — 安装到主屏幕提示条
     * ============================================================ */
    function PWAInstallBanner() {
      const [deferredPrompt, setDeferredPrompt] = useState(null);
      const [dismissed, setDismissed] = useState(() => {
        try { return localStorage.getItem('pwa_install_dismissed') === 'true'; } catch (e) { return false; }
      });
      const [showIosGuide, setShowIosGuide] = useState(false);

      // 检测 iOS（Safari）。iOS 没有 beforeinstallprompt API，需手动添加到主屏幕
      const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      // 已处于独立全屏运行状态（说明已装好）
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

      useEffect(() => {
        const handler = (e) => {
          e.preventDefault();
          setDeferredPrompt(e);
        };
        window.addEventListener('beforeinstallprompt', handler);
        return () => window.removeEventListener('beforeinstallprompt', handler);
      }, []);

      const handleInstall = async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        await deferredPrompt.userChoice;
        setDeferredPrompt(null);
      };

      const handleDismiss = () => {
        setDismissed(true);
        try { localStorage.setItem('pwa_install_dismissed', 'true'); } catch (e) { /* 忽略 */ }
      };

      // -------- Android / 桌面 Chrome：可直接调用系统安装面板 --------
      if (deferredPrompt && !dismissed) {
        return (
          <div className="bg-calm-blue text-white px-4 py-2.5 flex items-center justify-between animate-fadeIn">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-lg">📱</span>
              <span>安装到主屏幕，像原生应用一样使用</span>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={handleInstall} className="px-3 py-1.5 bg-white text-calm-blue-dark rounded-lg text-sm font-medium hover:bg-calm-blue-light transition">安装</button>
              <button onClick={handleDismiss} className="text-white/80 hover:text-white p-1" aria-label="关闭">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          </div>
        );
      }

      // -------- iOS Safari：无安装 API，显示"添加到主屏幕"步骤引导 --------
      if (isIOS && !isStandalone && !dismissed) {
        return (
          <>
            <div className="bg-calm-blue text-white px-4 py-2.5 flex items-center justify-between animate-fadeIn" onClick={() => setShowIosGuide(true)}>
              <div className="flex items-center gap-2 text-sm">
                <span className="text-lg">📱</span>
                <span>iPhone：点此查看「添加到主屏幕」步骤</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-3 py-1.5 bg-white text-calm-blue-dark rounded-lg text-sm font-medium">查看</span>
                <button onClick={(e) => { e.stopPropagation(); handleDismiss(); }} className="text-white/80 hover:text-white p-1" aria-label="关闭">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
            </div>

            {showIosGuide && (
              <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 animate-fadeIn" onClick={(e) => { if (e.target === e.currentTarget) setShowIosGuide(false); }}>
                <div className="absolute inset-0 bg-black/40 backdrop-blur-sm"></div>
                <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm animate-scaleIn overflow-hidden">
                  <div className="px-6 pt-6">
                    <h3 className="text-lg font-bold text-gray-800">添加到 iPhone 主屏幕</h3>
                    <p className="text-xs text-gray-400 mt-1">请务必用「Safari」浏览器打开，这样才会全屏、无地址栏</p>
                  </div>
                  <ol className="px-6 py-4 space-y-3 text-sm text-gray-700">
                    <li className="flex gap-3"><span className="flex-shrink-0 w-6 h-6 rounded-full bg-calm-blue text-white flex items-center justify-center text-xs font-bold">1</span><span>用 <b>Safari</b> 打开本链接</span></li>
                    <li className="flex gap-3"><span className="flex-shrink-0 w-6 h-6 rounded-full bg-calm-blue text-white flex items-center justify-center text-xs font-bold">2</span><span>点底部 <b>「分享」按钮</b>（方框 + 上箭头）</span></li>
                    <li className="flex gap-3"><span className="flex-shrink-0 w-6 h-6 rounded-full bg-calm-blue text-white flex items-center justify-center text-xs font-bold">3</span><span>下滑点 <b>「添加到主屏幕」</b> → 右上角 <b>「添加」</b></span></li>
                  </ol>
                  <div className="px-6 py-4 border-t border-gray-100 flex gap-3">
                    <button onClick={() => setShowIosGuide(false)} className="flex-1 py-2.5 bg-gray-100 text-gray-700 rounded-lg font-medium text-sm hover:bg-gray-200 transition">关闭</button>
                  </div>
                </div>
              </div>
            )}
          </>
        );
      }

      return null;
    }


    /* ============================================================
     * 主组件：App
     * ============================================================ */
    function App() {
      // 当前查看的日期（日程视图展示哪一天的数据）
      const [selectedDate, setSelectedDate] = useState(getTodayKey());
      // 视图切换：schedule | calendar
      const [activeTab, setActiveTab] = useState('schedule');
      // 日历游标 {year, month}
      const [calendarCursor, setCalendarCursor] = useState(() => {
        const now = new Date();
        return { year: now.getFullYear(), month: now.getMonth() };
      });
      // 日历刷新触发器（数据变更后递增，让日历重新扫描 localStorage）
      const [calendarRefresh, setCalendarRefresh] = useState(0);
      // 当天数据
      const [patients, setPatients] = useState([]);
      const [todos, setTodos] = useState([]);
      // 提醒弹窗
      const [showReminder, setShowReminder] = useState(false);
      const [previewDate, setPreviewDate] = useState(null); // 日历点日期预览
      const reminderDataRef = useRef({ patients: [], todos: [] });
      // 提醒时间设置列表（多时段、可启用禁用）
      const [reminderTimes, setReminderTimes] = useState(() => loadReminderTimes());
      // 是否显示提醒设置面板
      const [showReminderSettings, setShowReminderSettings] = useState(false);
      // 当前时间（用于设置面板信息显示，每秒更新）
      const [currentTime, setCurrentTime] = useState(() => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }));
      // 今日已触发提醒次数
      const [todayTriggeredCount, setTodayTriggeredCount] = useState(0);
      // 提醒定时器 ID 集合（用于清理旧 setTimeout）
      const timerIdsRef = useRef([]);
      // 上次检查的日期 key（跨天检测用）
      const lastDateKeyRef = useRef(getTodayKey());
      // 提醒声音开关
      const [reminderSoundEnabled, setReminderSoundEnabled] = useState(() => loadReminderSoundEnabled());
      // Toast 提示消息
      const [toastMessage, setToastMessage] = useState(null);
      // 周视图参考日期
      const [weekRefDate, setWeekRefDate] = useState(getTodayKey());

      /* ---------- 切换日期时加载该天数据 ---------- */
      useEffect(() => {
        try {
          const p = localStorage.getItem(getStorageKey(selectedDate, 'patients'));
          const t = localStorage.getItem(getStorageKey(selectedDate, 'todos'));
          // 加载时清洗脏数据（置默认值），绝不整条删除用户数据
          const parsedP = p ? JSON.parse(p) : [];
          const parsedT = t ? JSON.parse(t) : [];
          setPatients(Array.isArray(parsedP) ? parsedP.map(sanitizePatient).filter(Boolean) : []);
          setTodos(Array.isArray(parsedT) ? parsedT.map((td) => (td && typeof td === 'object' ? td : null)).filter(Boolean) : []);
        } catch (e) {
          console.error('读取本地数据失败：', e);
          setPatients([]); setTodos([]);
          setToastMessage('⚠️ 读取数据失败，可能是数据损坏，建议从备份恢复');
        }
      }, [selectedDate]);

      /* ---------- 数据写入 localStorage（当前 selectedDate） ---------- */
      const toastRef = useRef(null);
      toastRef.current = setToastMessage;

      useEffect(() => {
        try {
          localStorage.setItem(getStorageKey(selectedDate, 'patients'), JSON.stringify(patients));
          setCalendarRefresh(n => n + 1);
        } catch (e) {
          console.error('保存患者数据失败：', e);
          if (e.name === 'QuotaExceededError' || e.code === 22) {
            toastRef.current?.('⚠️ 本地存储空间不足，请立即备份数据并清理历史记录');
          } else {
            toastRef.current?.('⚠️ 保存失败，请刷新页面重试');
          }
        }
      }, [patients, selectedDate]);

      useEffect(() => {
        try {
          localStorage.setItem(getStorageKey(selectedDate, 'todos'), JSON.stringify(todos));
          setCalendarRefresh(n => n + 1);
        } catch (e) {
          console.error('保存待办数据失败：', e);
          if (e.name === 'QuotaExceededError' || e.code === 22) {
            toastRef.current?.('⚠️ 本地存储空间不足，请立即备份数据并清理历史记录');
          } else {
            toastRef.current?.('⚠️ 待办保存失败，请刷新页面重试');
          }
        }
      }, [todos, selectedDate]);

      /* ---------- 定时提醒：扫描未完成项，有则弹窗 ---------- */
      const checkAndRemind = useCallback(() => {
        // 提醒只针对今天的数据
        const todayKey = getTodayKey();
        let todayPatients = patients;
        let todayTodos = todos;
        if (selectedDate !== todayKey) {
          // 如果当前查看的不是今天，从 localStorage 读今天的数据
          try {
            const p = localStorage.getItem(getStorageKey(todayKey, 'patients'));
            const t = localStorage.getItem(getStorageKey(todayKey, 'todos'));
            todayPatients = p ? JSON.parse(p) : [];
            todayTodos = t ? JSON.parse(t) : [];
          } catch (e) { /* 忽略 */ }
        }
        // 筛选未完成项
        const pendingPatients = todayPatients.filter(p => !p.completed);
        const pendingTodos = todayTodos.filter(t => !t.completed);
        // 有未完成项才弹窗，否则静默
        if (pendingPatients.length > 0 || pendingTodos.length > 0) {
          reminderDataRef.current = { patients: todayPatients, todos: todayTodos };
          setShowReminder(true);
          playReminderSoundIfEnabled(); // 播放提醒声音
        }
      }, [patients, todos, selectedDate]);

      /* ---------- 定时器调度：为所有启用的提醒时间注册 setTimeout ---------- */
      const scheduleTimers = useCallback((times, triggerFn) => {
        timerIdsRef.current.forEach(id => clearTimeout(id));
        timerIdsRef.current = [];
        const now = new Date();
        const todayKey = getTodayKey();
        times.forEach(({ time, enabled }) => {
          if (!enabled) return;
          const [h, m] = time.split(':').map(Number);
          const target = new Date();
          target.setHours(h, m, 0, 0);
          const msUntil = target.getTime() - now.getTime();
          const flagKey = `reminded_${todayKey}_${time}`;
          if (sessionStorage.getItem(flagKey)) return;
          if (msUntil <= 0) {
            // 时间已过但未触发（如浏览器后台恢复），立即补发一次
            sessionStorage.setItem(flagKey, '1');
            setTodayTriggeredCount(c => c + 1);
            triggerFn();
            return;
          }
          const timerId = setTimeout(() => {
            sessionStorage.setItem(flagKey, '1');
            setTodayTriggeredCount(c => c + 1);
            triggerFn();
          }, msUntil);
          timerIdsRef.current.push(timerId);
        });
      }, []);

      /* ---------- 初始注册 + reminderTimes 变化时重新注册定时器 ---------- */
      useEffect(() => {
        scheduleTimers(reminderTimes, checkAndRemind);
        return () => { timerIdsRef.current.forEach(id => clearTimeout(id)); timerIdsRef.current = []; };
      }, [reminderTimes, checkAndRemind, scheduleTimers]);

      /* ---------- 跨天检测：每分钟检查日期是否变更 ---------- */
      useEffect(() => {
        const checkCrossDay = () => {
          const todayKey = getTodayKey();
          if (todayKey !== lastDateKeyRef.current) {
            // 日期已变更 → 重置计数 + 重新调度
            lastDateKeyRef.current = todayKey;
            setTodayTriggeredCount(0);
            scheduleTimers(reminderTimes, checkAndRemind);
          }
        };
        const intervalId = setInterval(checkCrossDay, 60000); // 每分钟检查
        return () => clearInterval(intervalId);
      }, [reminderTimes, checkAndRemind, scheduleTimers]);

      /* ---------- 页面重新可见时补漏检查 ---------- */
      useEffect(() => {
        const handleVisibilityChange = () => {
          if (document.hidden) return;
          // 页面重新可见
          const todayKey = getTodayKey();
          // 1. 先检查是否跨天
          if (todayKey !== lastDateKeyRef.current) {
            lastDateKeyRef.current = todayKey;
            setTodayTriggeredCount(0);
            scheduleTimers(reminderTimes, checkAndRemind);
            return;
          }
          // 2. 补漏：遍历所有启用的提醒时间，已过但未触发 → 立即触发
          const now = new Date();
          const nowMinutes = now.getHours() * 60 + now.getMinutes();
          reminderTimes.forEach(({ time, enabled }) => {
            if (!enabled) return;
            const [h, m] = time.split(':').map(Number);
            const targetMinutes = h * 60 + m;
            const flagKey = `reminded_${todayKey}_${time}`;
            if (nowMinutes >= targetMinutes && !sessionStorage.getItem(flagKey)) {
              sessionStorage.setItem(flagKey, '1');
              setTodayTriggeredCount(c => c + 1);
              checkAndRemind();
            }
          });
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
      }, [reminderTimes, checkAndRemind, scheduleTimers]);

      /* ---------- 实时时钟（用于设置面板信息显示） ---------- */
      useEffect(() => {
        const updateClock = () => {
          setCurrentTime(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }));
        };
        const intervalId = setInterval(updateClock, 1000);
        return () => clearInterval(intervalId);
      }, []);

      /* ---------- 患者操作 ---------- */
      const handleAddPatient = useCallback((newPatient) => setPatients(prev => [...prev, newPatient]), []);
      const handleTogglePatient = useCallback((id) => setPatients(prev => prev.map(p => p.id === id ? { ...p, completed: !p.completed } : p)), []);
      const handleDeletePatient = useCallback((id) => setPatients(prev => prev.filter(p => p.id !== id)), []);
      // 编辑患者：保持同一ID，仅更新字段内容（流水和历史记录不断）
      const handleEditPatient = useCallback((updatedPatient) => setPatients(prev => prev.map(p => p.id === updatedPatient.id ? { ...p, ...updatedPatient } : p)), []);

      /* ---------- 待办操作 ---------- */
      const handleAddTodo = useCallback((newTodo) => setTodos(prev => [...prev, newTodo]), []);
      const handleToggleTodo = useCallback((id) => setTodos(prev => prev.map(t => t.id === id ? { ...t, completed: !t.completed } : t)), []);
      const handleDeleteTodo = useCallback((id) => setTodos(prev => prev.filter(t => t.id !== id)), []);

      /* ---------- 测试提醒 ---------- */
      const handleTestReminder = useCallback(() => {
        const todayKey = getTodayKey();
        let todayPatients = patients;
        let todayTodos = todos;
        if (selectedDate !== todayKey) {
          try {
            const p = localStorage.getItem(getStorageKey(todayKey, 'patients'));
            const t = localStorage.getItem(getStorageKey(todayKey, 'todos'));
            todayPatients = p ? JSON.parse(p) : [];
            todayTodos = t ? JSON.parse(t) : [];
          } catch (e) { /* 忽略 */ }
        }
        reminderDataRef.current = { patients: todayPatients, todos: todayTodos };
        setShowReminder(true);
        playReminderSoundIfEnabled(); // 播放提醒声音
      }, [patients, todos, selectedDate]);

      /* ---------- 保存提醒设置（写入 localStorage + 更新状态 → 自动重新调度定时器） ---------- */
      const handleSaveReminderTimes = useCallback((newTimes) => {
        setReminderTimes(newTimes);
        saveReminderTimes(newTimes);
      }, []);

      /* ---------- 跳转处理：关闭提醒弹窗 → 切到今日日程 Tab ---------- */
      const handleJumpToSchedule = useCallback(() => {
        setShowReminder(false);
        setSelectedDate(getTodayKey());
        setActiveTab('schedule');
      }, []);

      /* ---------- F1: 导出本月 CSV ---------- */
      const handleExportCSV = useCallback(() => {
        const now = new Date();
        const csv = exportMonthCSV(now.getFullYear(), now.getMonth());
        const filename = `康复师流水记录_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}.csv`;
        downloadFile(filename, csv, 'text/csv;charset=utf-8');
        setToastMessage('CSV 已导出');
      }, []);

      /* ---------- F2: 复制当日患者到明天 ---------- */
      const handleCopyToTomorrow = useCallback((dateKey, count) => {
        const tomorrowKey = getTomorrowKey(dateKey);
        try {
          const currentPatients = JSON.parse(localStorage.getItem(getStorageKey(dateKey, 'patients')) || '[]');
          if (currentPatients.length === 0) return;
          const existingTomorrow = JSON.parse(localStorage.getItem(getStorageKey(tomorrowKey, 'patients')) || '[]');
          // 合并：保留明天已有安排（不覆盖），追加今天的副本（新 ID、重置完成态）
          const newPatients = currentPatients.map(p => ({ ...p, id: genId(), completed: false, createdAt: Date.now() }));
          const merged = [...existingTomorrow, ...newPatients];
          localStorage.setItem(getStorageKey(tomorrowKey, 'patients'), JSON.stringify(merged));
          setCalendarRefresh(n => n + 1);
          if (existingTomorrow.length > 0) {
            setToastMessage(`已复制 ${newPatients.length} 位患者到明天（明天原有 ${existingTomorrow.length} 条已保留）`);
          } else {
            setToastMessage(`已复制 ${newPatients.length} 位患者到明天`);
          }
        } catch (e) {
          setToastMessage('复制失败，请重试');
        }
      }, []);

      /* ---------- F4: 声音开关切换 ---------- */
      const handleSoundToggle = useCallback((enabled) => {
        setReminderSoundEnabled(enabled);
        saveReminderSoundEnabled(enabled);
        if (enabled) playReminderBeep(); // 开启时立即播放一次测试
      }, []);

      /* ---------- F5: 数据备份 ---------- */
      const handleBackup = useCallback(() => {
        const json = exportAllData();
        downloadFile(`康复师数据备份_${getTodayKey()}.json`, json, 'application/json');
        setToastMessage('数据备份已下载');
      }, []);

      /* ---------- F5: 数据恢复 ---------- */
      const handleRestore = useCallback((file) => {
        const reader = new FileReader();
        reader.onload = (e) => {
          try {
            const result = importAllData(e.target.result);
            // 重载所有状态
            const p = localStorage.getItem(getStorageKey(selectedDate, 'patients'));
            const t = localStorage.getItem(getStorageKey(selectedDate, 'todos'));
            setPatients(p ? JSON.parse(p) : []);
            setTodos(t ? JSON.parse(t) : []);
            setReminderTimes(loadReminderTimes());
            setReminderSoundEnabled(loadReminderSoundEnabled());
            setCalendarRefresh(n => n + 1);
            let msg = `数据恢复成功，共恢复 ${result.count} 条记录`;
            if (result.invalidCount > 0) {
              msg += `（已过滤 ${result.invalidCount} 条异常数据）`;
            }
            setToastMessage(msg);
          } catch (err) {
            setToastMessage(`数据恢复失败：${err.message}`);
          }
        };
        reader.readAsText(file);
      }, [selectedDate]);

      /* ---------- 日历点日期 → 弹预览；点"去当日编辑"→ 切日程视图 ---------- */
      const handleSelectDay = useCallback((dateKey) => { setPreviewDate(dateKey); }, []);
      const handleGoEditFromPreview = useCallback(() => {
        setSelectedDate(previewDate);
        setPreviewDate(null);
        setActiveTab('schedule');
      }, [previewDate]);

      return (
        <div className="min-h-screen pb-20">
          {/* 顶部标题栏 */}
          <header className="bg-white/80 backdrop-blur-md shadow-sm sticky top-0 z-40 border-b border-calm-blue-50">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                    <span className="text-calm-blue">🏥</span>
                    康复师今日日程管理
                  </h1>
                  <p className="text-sm text-gray-500 mt-0.5">{formatDateCN(getTodayKey())}</p>
                </div>
                <div className="flex items-center gap-3">
                  {/* 提醒设置入口 */}
                  <button
                    onClick={() => setShowReminderSettings(true)}
                    className="flex items-center gap-1.5 px-3 py-2 text-sm text-calm-blue-dark bg-calm-blue-light hover:bg-calm-blue-50 rounded-lg transition font-medium"
                    title="提醒设置"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" /></svg>
                    <span className="hidden sm:inline">⏰ 提醒设置</span>
                  </button>
                  {/* F5: 数据备份/恢复按钮 */}
                  <DataSyncButtons onBackup={handleBackup} onRestore={handleRestore} />
                  <div className="flex items-center gap-2 text-sm text-gray-400">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                    数据自动保存至本地
                  </div>
                </div>
              </div>
            </div>
          </header>

          {/* F6: PWA 安装提示横幅 */}
          <PWAInstallBanner />

          {/* 主体 */}
          <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
            {/* 月度流水面板 */}
            <MonthlyRevenuePanel refreshTrigger={calendarRefresh} />

            {/* Tab 导航 */}
            <TabNav active={activeTab} onChange={setActiveTab} />

            {activeTab === 'schedule' ? (
              <>
                {/* 日期选择器（查看任意一天） */}
                <DateSelector selectedDate={selectedDate} onChange={setSelectedDate} />

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <PatientSchedule
                    patients={patients}
                    onAdd={handleAddPatient}
                    onToggle={handleTogglePatient}
                    onDelete={handleDeletePatient}
                    onEdit={handleEditPatient}
                    selectedDate={selectedDate}
                    onExportCSV={handleExportCSV}
                    onCopyToTomorrow={handleCopyToTomorrow}
                  />
                  <TodoList
                    todos={todos}
                    onAdd={handleAddTodo}
                    onToggle={handleToggleTodo}
                    onDelete={handleDeleteTodo}
                  />
                </div>
              </>
            ) : (
              <CalendarView
                cursor={calendarCursor}
                onCursorChange={setCalendarCursor}
                refreshTrigger={calendarRefresh}
                onSelectDay={handleSelectDay}
                weekRefDate={weekRefDate}
                onWeekRefDateChange={setWeekRefDate}
              />
            )}
          </main>

          {/* 测试提醒按钮 */}
          <button
            onClick={handleTestReminder}
            className="fixed bottom-6 right-6 z-30 px-4 py-2.5 bg-amber-500 text-white rounded-full shadow-lg hover:bg-amber-600 transition text-sm font-medium flex items-center gap-1.5 hover:scale-105 active:scale-95"
            title="点击立即弹出一次未完成提醒"
          >
            <span className="text-base">🧪</span>
            测试提醒
          </button>

          {/* 日历点日期预览弹窗 */}
          {previewDate && (
            <DayPreviewModal
              dateKey={previewDate}
              onClose={() => setPreviewDate(null)}
              onGoEdit={handleGoEditFromPreview}
            />
          )}

          {/* 提醒弹窗（多时段触发） */}
          {showReminder && (
            <ReminderModal
              data={reminderDataRef.current}
              onClose={() => setShowReminder(false)}
              onJumpToSchedule={handleJumpToSchedule}
            />
          )}

          {/* 提醒设置面板 */}
          {showReminderSettings && (
            <ReminderSettingsModal
              reminderTimes={reminderTimes}
              currentTime={currentTime}
              todayTriggeredCount={todayTriggeredCount}
              todayPendingCount={getTodayPendingCount()}
              onSave={handleSaveReminderTimes}
              onClose={() => setShowReminderSettings(false)}
              onTestReminder={handleTestReminder}
              soundEnabled={reminderSoundEnabled}
              onSoundToggle={handleSoundToggle}
            />
          )}

          {/* F2: Toast 轻量提示 */}
          {toastMessage && <Toast message={toastMessage} onClose={() => setToastMessage(null)} />}
        </div>
      );
    }

    /* ============================================================
     * 渲染
     * ============================================================ */
    ReactDOM.createRoot(document.getElementById('root')).render(<App />);
  
