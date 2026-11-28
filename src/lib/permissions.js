// Единый реестр прав. Добавляешь новую систему — дописываешь сюда одну строку,
// и галочка автоматически появляется в разделе «Сотрудники», а страница защищается can(session, "ключ").
export const PERMISSIONS = [
  { key: "moderate", label: "Модерация объявлений" },
  { key: "managed", label: "Объекты в управлении" },
  { key: "leads", label: "Заявки клиентов (все обращения с сайта)" },
  { key: "crm", label: "CRM (собственники, объекты собственников, показы)" },
  { key: "news", label: "Новости" },
  { key: "complexes", label: "Новостройки (ЖК и планировки)" },
  { key: "realtors", label: "Риелторы" },
  { key: "users", label: "Пользователи" },
];

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);
