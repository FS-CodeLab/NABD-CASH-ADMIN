# NABD CASH — Admin Control Center

لوحة إدارة نبض كاش المستقلة، مع صلاحيات مبنية على أدوار Supabase. تشمل مراجعة التجار وملفات KYC وطلبات الإيداع وتفعيل المحافظ بعد اعتماد KYC وإدارة إعدادات مزودي الدفع.

## Local
```bash
cp .env.example .env.local
npm install
npm run dev
```

## Vercel
- Framework: Vite
- Build command: `npm run build`
- Output directory: `dist`
- Root directory: `./`
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`

إنشاء التاجر واستقبال أسرار المزودين يتم عبر Edge Functions منشورة ومتحققة من JWT والدور. لا تضف Service Role Key إلى المتغيرات التي تبدأ بـ `VITE_`.
