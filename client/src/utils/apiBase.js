// Our server's address, for everything that calls it. The setting may be given with or
// without /api/v1, so always take it from here and never from the setting itself.
const setting = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5001/api/v1';

const apiBase = setting.includes('/api/v1') ? setting : `${setting.replace(/\/$/, '')}/api/v1`;

export default apiBase;
