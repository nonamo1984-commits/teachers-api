function normalizeKey(k) {
  return String(k || '')
    .toLowerCase()
    .replace(/[\u200f\u200e]/g, '')
    .replace(/[^a-z\u0600-\u06FF]+/g, '');
}

function mapTeacherRecord(rawObj) {
  const entries = Object.entries(rawObj || {}).reduce((acc, [k, v]) => {
    acc[normalizeKey(k)] = v;
    return acc;
  }, {});

  const pick = (keys) => {
    for (const k of keys) {
      const nk = normalizeKey(k);
      if (entries[nk] != null && String(entries[nk]).trim() !== '') return String(entries[nk]).trim();
    }
    return '';
  };

  const name = pick([
    'name','الاسم','اسمالمعلم','اسم','اسمالموظف','الاسمالرباعي','الاسم الرباعي','اسم اول','اسمالأول','اسمالاول','firstname','lastname','اسمالعائلة','اسم العائلة'
  ]);

  const employeeId = pick([
    'employeeid','id','nationalid','national_id','civilid','السجل المدني','السجل','رقمالهوية','رقمالهويه','رقم الهوية','رقمالسجل','الرقمالوظيفي','الرقمالوظيفى','الرقم الوظيفي','هوية','رقمالموظف','اسمالمستخدم','اسم المستخدم','username'
  ]);

  const specialty = pick([
    'specialty','subject','التخصص','المادة','مجال التدريس','المسمى الوظيفي','التخصصالدقيق'
  ]);

  const whatsapp = pick([
    'whatsapp','mobile','phone','الجوال','الهاتف','رقم الجوال','رقمالجوال','رقم الهاتف'
  ]);

  if (!name || !employeeId) return null;
  return { name, employeeId, specialty, whatsapp };
}

module.exports = { mapTeacherRecord, normalizeKey };


