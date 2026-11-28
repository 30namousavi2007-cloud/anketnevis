import '@testing-library/jest-dom/vitest';

// jsdom تابع scrollTo را پیاده‌سازی نکرده است
window.scrollTo = () => {};
