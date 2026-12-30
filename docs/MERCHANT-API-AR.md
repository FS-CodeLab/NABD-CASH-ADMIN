# بوابة تكامل التجار — نبض كاش

## الحالة الحالية
تم تجهيز أساس قاعدة البيانات ونقطتي Edge Function:
- `merchant-api-keys`: إصدار مفاتيح API للتاجر النشط، عرض بياناتها الوصفية، وإلغاؤها.
- `merchant-api`: استقبال طلبات API بمفتاح التاجر وإنشاء/قراءة Payment Intent.

**تنبيه:** إنشاء Payment Intent لا يعني خصم المبلغ. موافقة العميل داخل تطبيق نبض كاش، والخصم الفعلي، والتسوية، والاسترداد، وإرسال Webhooks ما زالت مراحل مستقلة لا يجوز اعتبارها مفعلة قبل استكمالها واختبارها.

## إصدار المفتاح
Endpoint:
`POST https://kitcmbrvclbwiujtcfpa.supabase.co/functions/v1/merchant-api-keys`

يتطلب جلسة Supabase صالحة لحساب مالك متجر حالته `active`.
Body:
```json
{"action":"issue","label":"متجر الإنتاج","environment":"test"}
```
البيئة الافتراضية `test`. يمكن طلب `live` فقط عند الاستعداد. يعرض المفتاح الخام مرة واحدة فقط؛ يجب حفظه في مخزن أسرار الخادم لدى التاجر وعدم وضعه في JavaScript أو تطبيق المتصفح.

لإلغاء مفتاح:
```json
{"action":"revoke","key_id":"UUID"}
```
لعرض قائمة المفاتيح:
```json
{"action":"list"}
```

## إنشاء طلب دفع
Endpoint:
`POST https://kitcmbrvclbwiujtcfpa.supabase.co/functions/v1/merchant-api`

Headers:
```
Authorization: Bearer nbc_test_YOUR_SECRET
Content-Type: application/json
Idempotency-Key: unique-order-payment-key-0001
```

Body:
```json
{
  "action":"create_payment",
  "merchant_order_id":"ORDER-10025",
  "amount":25.00,
  "currency":"ILS",
  "description":"طلب رقم 10025",
  "return_url":"https://shop.example.com/payment/return",
  "cancel_url":"https://shop.example.com/payment/cancel",
  "metadata":{"order_id":"10025"}
}
```

## الاستعلام عن طلب الدفع
```json
{"action":"get_payment","reference":"NBC-REFERENCE"}
```

## متطلبات الأمان
- لا ترسل مفتاح API من الواجهة الأمامية؛ كل الطلبات الحساسة تمر من خادم المتجر.
- استخدم HTTPS فقط.
- احتفظ بمفتاح idempotency ثابت لكل محاولة شراء منطقية.
- لا تعتبر الطلب مدفوعاً إلا بعد تأكيد حالة نهائية من نبض كاش.
- لا تعتمد على return_url لإثبات الدفع.
- لا تخزن بيانات البطاقة أو كلمات المرور في metadata.
- مفاتيح API تحفظ كـ SHA-256 hash فقط؛ لا يمكن استرجاع المفتاح الخام بعد الإصدار.
- صلاحية المفتاح مرتبطة بحالة اعتماد التاجر ويمكن إلغاؤه من لوحة إدارة المفاتيح.

## الخدمات
تم إدراج قوالب خدمات غير مفعلة افتراضياً: شحن جوال، شحن أوريدو، الكهرباء، المياه، والإنترنت. لا يتم تفعيل أي خدمة قبل الحصول على وثائق المزود، إعداد بيانات الاتصال السرية في Vault، بناء Adapter مناسب، واختبار Sandbox ثم اختبار الإنتاج بمبالغ محدودة.
