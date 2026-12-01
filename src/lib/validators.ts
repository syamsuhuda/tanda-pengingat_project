import { z } from "zod";
import { hmTimeToMinutes, isValidHmTime, isValidYmdDate } from "./timezone";
import { isValidIndonesianPhone, normalizeIndonesianPhone } from "./whatsapp";

export const ymdDateSchema = z
  .string()
  .trim()
  .refine(isValidYmdDate, "Format tanggal harus YYYY-MM-DD yang valid");

const hmTimeSchema = z
  .string()
  .trim()
  .refine(isValidHmTime, "Format jam harus HH:mm (00:00 sampai 23:59)");

const optionalMapsUrlSchema = z
  .string()
  .trim()
  .max(500, "Link Google Maps maksimal 500 karakter")
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    },
    "Link Google Maps harus diawali http:// atau https://",
  )
  .optional()
  .transform((val) => (val ? val : undefined));

export const optionalIndonesianPhoneSchema = z
  .string()
  .trim()
  .max(30, "Nomor WhatsApp terlalu panjang")
  .optional()
  .transform((val) => {
    if (!val) return undefined;
    const normalized = normalizeIndonesianPhone(val);
    return normalized || undefined;
  })
  .refine(
    (normalized) => !normalized || isValidIndonesianPhone(normalized),
    "Format nomor WhatsApp harus valid (awalan 08xxx atau 628xxx, 10-15 digit)",
  );

export const notificationChannelSchema = z.enum(["email", "whatsapp", "both"]);

export const whatsappTestSchema = z.object({
  to: z
    .string()
    .trim()
    .max(30, "Nomor WhatsApp terlalu panjang")
    .optional()
    .transform((val) => {
      if (!val) return undefined;
      return normalizeIndonesianPhone(val);
    })
    .refine(
      (normalized) => !normalized || isValidIndonesianPhone(normalized),
      "Format nomor WhatsApp harus valid (awalan 08xxx atau 628xxx, 10-15 digit)",
    ),
  message: z
    .string()
    .trim()
    .max(1000, "Pesan tes maksimal 1000 karakter")
    .optional()
    .transform((val) => (val ? val : undefined)),
});

export const strictSixDigitPinSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "PIN harus tepat 6 digit angka");

export const loginSchema = z.object({
  pin: z.string().trim().min(4, "PIN minimal 4 karakter").max(64, "PIN terlalu panjang"),
});

export const verifyOtpSchema = z.object({
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Kode OTP harus tepat 6 digit angka"),
});

export const verificationTokenSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{64}$/, "Tiket verifikasi tidak valid atau sudah kedaluwarsa");

export const changePinSchema = z
  .object({
    verificationToken: verificationTokenSchema,
    currentPin: z
      .string()
      .trim()
      .min(4, "PIN saat ini minimal 4 karakter")
      .max(64, "PIN saat ini terlalu panjang"),
    newPin: strictSixDigitPinSchema,
    confirmNewPin: strictSixDigitPinSchema,
  })
  .refine((data) => data.newPin === data.confirmNewPin, {
    message: "Konfirmasi PIN baru tidak cocok",
    path: ["confirmNewPin"],
  })
  .refine((data) => data.newPin !== data.currentPin, {
    message: "PIN baru tidak boleh sama dengan PIN saat ini",
    path: ["newPin"],
  });

export const forgotPinRequestSchema = z.object({});

export const forgotPinResetSchema = z
  .object({
    verificationToken: verificationTokenSchema,
    newPin: strictSixDigitPinSchema,
    confirmNewPin: strictSixDigitPinSchema,
  })
  .refine((data) => data.newPin === data.confirmNewPin, {
    message: "Konfirmasi PIN baru tidak cocok",
    path: ["confirmNewPin"],
  });

export const cronAttendanceSchema = z.object({
  stage: z.enum(["auto", "morning", "afternoon", "urgent"]).default("auto"),
  source: z
    .string()
    .trim()
    .max(40, "Nama sumber cron maksimal 40 karakter")
    .optional()
    .transform((val) => (val ? val : undefined)),
});

export const confirmAttendanceSchema = z.union([
  z.object({
    date: ymdDateSchema,
    token: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, "Token konfirmasi tidak valid"),
    via: z.string().trim().max(32).optional(),
  }),
  z.object({
    manual: z.literal(true),
    date: ymdDateSchema.optional(),
  }),
]);

export const triggerAttendanceSchema = z.object({
  customNote: z
    .string()
    .trim()
    .max(500, "Catatan tambahan maksimal 500 karakter")
    .optional()
    .transform((val) => (val ? val : undefined)),
  note: z
    .string()
    .trim()
    .max(500, "Catatan tambahan maksimal 500 karakter")
    .optional()
    .transform((val) => (val ? val : undefined)),
  senderName: z
    .string()
    .trim()
    .min(1, "Nama pengirim minimal 1 karakter")
    .max(60, "Nama pengirim maksimal 60 karakter")
    .optional()
    .transform((val) => (val ? val : undefined)),
  useActiveMessage: z.boolean().optional().default(false),
  includeIcs: z.boolean().optional(),
  channel: notificationChannelSchema.optional(),
  forceSend: z.boolean().default(false),
});

export const pauseConfigSchema = z.object({
  paused: z.boolean(),
  note: z
    .string()
    .trim()
    .max(240, "Catatan jeda maksimal 240 karakter")
    .optional()
    .transform((val) => (val ? val : undefined)),
});

export const recipientConfigSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Nama pasangan wajib diisi")
      .max(60, "Nama pasangan maksimal 60 karakter"),
    email: z.string().trim().email("Format email pasangan tidak valid").max(160),
    whatsapp: optionalIndonesianPhoneSchema,
    channel: notificationChannelSchema.optional().default("email"),
  })
  .superRefine((data, ctx) => {
    if ((data.channel === "whatsapp" || data.channel === "both") && !data.whatsapp) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Nomor WhatsApp wajib diisi jika kanal WhatsApp atau Keduanya dipilih.",
        path: ["whatsapp"],
      });
    }
  });

export const senderConfigSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Nama pengirim wajib diisi")
    .max(60, "Nama pengirim maksimal 60 karakter"),
});

export const customMessageSchema = z.object({
  message: z.string().trim().max(500, "Pesan khusus maksimal 500 karakter"),
  scope: z.enum(["today_only", "always"]).default("today_only"),
});

export const addOffDaysSchema = z.object({
  dates: z
    .array(ymdDateSchema)
    .min(1, "Pilih minimal satu tanggal libur")
    .max(31, "Maksimal 31 tanggal dalam satu permintaan"),
  note: z
    .string()
    .trim()
    .max(160, "Catatan libur maksimal 160 karakter")
    .optional()
    .transform((val) => (val ? val : undefined)),
});

export const weeklyOffDaysSchema = z.object({
  weeklyOffDays: z
    .array(z.number().int("Hari harus berupa angka bulat 0-6").min(0).max(6))
    .max(7, "Maksimal 7 hari dalam seminggu")
    .transform((days) => Array.from(new Set(days))),
});

export const activeOverrideDateSchema = z.object({
  date: ymdDateSchema,
  activeOverride: z.boolean(),
});

const scheduleStageSchema = z.object({
  enabled: z.boolean(),
  time: hmTimeSchema,
});

export const scheduleConfigSchema = z
  .object({
    morning: scheduleStageSchema,
    afternoon: scheduleStageSchema,
    urgent: scheduleStageSchema,
  })
  .superRefine((data, ctx) => {
    if (!data.morning.enabled && !data.afternoon.enabled && !data.urgent.enabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Minimal satu tahap pengingat harus aktif.",
        path: ["morning"],
      });
      return;
    }

    const morningMin = hmTimeToMinutes(data.morning.time);
    const afternoonMin = hmTimeToMinutes(data.afternoon.time);
    const urgentMin = hmTimeToMinutes(data.urgent.time);

    if (data.morning.enabled && data.afternoon.enabled && morningMin >= afternoonMin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Jam Pengingat Pagi harus lebih awal dari jam Pengecekan Sore.",
        path: ["afternoon", "time"],
      });
    }

    if (data.afternoon.enabled && data.urgent.enabled && afternoonMin >= urgentMin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Jam Pengecekan Sore harus lebih awal dari jam Peringatan Urgent.",
        path: ["urgent", "time"],
      });
    }

    if (data.morning.enabled && data.urgent.enabled && morningMin >= urgentMin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Jam Pengingat Pagi harus lebih awal dari jam Peringatan Urgent.",
        path: ["urgent", "time"],
      });
    }
  });

export const resetAttendanceSchema = z.object({
  clearSentLocks: z.boolean().optional().default(false),
});

export const attendanceIcsConfigSchema = z
  .object({
    enabledStages: z.object({
      morning: z.boolean(),
      afternoon: z.boolean(),
      urgent: z.boolean(),
    }),
    manualIncludeIcs: z.boolean(),
    startOffsetMinutes: z.union([
      z.literal(10),
      z.literal(15),
      z.literal(20),
      z.literal(30),
      z.literal(45),
      z.literal(60),
    ]),
    durationMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    alarmBeforeMinutes: z.union([
      z.literal(0),
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(30),
    ]),
  })
  .superRefine((data, ctx) => {
    const bufferMinutes = data.startOffsetMinutes - data.alarmBeforeMinutes;
    if (bufferMinutes < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Jeda antara waktu kirim dan bunyi alarm minimal 5 menit agar notifikasi Google Calendar sempat masuk di HP.",
        path: ["alarmBeforeMinutes"],
      });
    }
  });

export const createContactSchema = z.object({
  name: z.string().trim().min(1, "Nama kontak wajib diisi").max(80, "Nama maksimal 80 karakter"),
  email: z.string().trim().email("Format email tidak valid").max(160),
  whatsapp: optionalIndonesianPhoneSchema,
  group: z
    .string()
    .trim()
    .min(1, "Nama grup wajib diisi")
    .max(50, "Nama grup maksimal 50 karakter")
    .default("Umum"),
});

export const updateContactSchema = z
  .object({
    name: z.string().trim().min(1, "Nama kontak wajib diisi").max(80).optional(),
    email: z.string().trim().email("Format email tidak valid").max(160).optional(),
    whatsapp: optionalIndonesianPhoneSchema,
    group: z.string().trim().min(1, "Nama grup wajib diisi").max(50).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.email !== undefined ||
      data.whatsapp !== undefined ||
      data.group !== undefined,
    "Minimal satu field harus diubah",
  );

export const itinerarySessionSchema = z
  .object({
    title: z.string().trim().min(1, "Judul acara wajib diisi").max(140, "Judul maksimal 140 karakter"),
    date: ymdDateSchema,
    startTime: hmTimeSchema,
    endTime: hmTimeSchema,
    locationName: z
      .string()
      .trim()
      .max(180, "Nama lokasi maksimal 180 karakter")
      .optional()
      .transform((val) => (val ? val : undefined)),
    mapsUrl: optionalMapsUrlSchema,
    description: z
      .string()
      .trim()
      .max(1200, "Deskripsi maksimal 1200 karakter")
      .optional()
      .transform((val) => (val ? val : undefined)),
  })
  .refine((session) => session.startTime !== session.endTime, {
    message: "Jam selesai tidak boleh sama dengan jam mulai",
    path: ["endTime"],
  });

export const whatsappGroupTargetSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "ID grup WhatsApp tidak boleh kosong")
    .max(120, "ID grup WhatsApp terlalu panjang")
    .refine((val) => val.endsWith("@g.us"), "ID grup WhatsApp harus berakhiran @g.us"),
  name: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((val) => (val ? val : undefined)),
  mentionMode: z.enum(["none", "all", "selected"]).optional().default("none"),
  mentionJids: z
    .array(z.string().trim().min(1).max(120))
    .max(500)
    .optional()
    .default([]),
});

export const sendItinerarySchema = z
  .object({
    mode: z.enum(["date", "event", "friends"]),
    contactIds: z.array(z.string().trim().min(1)).max(30).default([]),
    manualEmails: z
      .array(z.string().trim().email("Salah satu email manual tidak valid").max(160))
      .max(30)
      .default([]),
    senderName: z
      .string()
      .trim()
      .max(60, "Nama pengirim maksimal 60 karakter")
      .optional()
      .transform((val) => (val ? val : undefined)),
    categoryLabel: z
      .string()
      .trim()
      .min(1, "Kategori acara minimal 1 karakter")
      .max(40, "Kategori acara maksimal 40 karakter")
      .optional()
      .transform((val) => (val ? val : undefined)),
    messageTone: z.enum(["formal", "natural", "casual", "custom"]).optional().default("natural"),
    customIntroMessage: z
      .string()
      .trim()
      .max(600, "Pesan pembuka maksimal 600 karakter")
      .optional()
      .transform((val) => (val ? val : undefined)),
    subject: z
      .string()
      .trim()
      .min(1, "Subjek email wajib diisi")
      .max(180, "Subjek maksimal 180 karakter"),
    alarmMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(30),
    icsMode: z.enum(["combined", "separate"]).default("combined"),
    channel: notificationChannelSchema.optional().default("email"),
    manualWhatsApps: z
      .array(
        z
          .string()
          .trim()
          .max(30)
          .transform((val) => normalizeIndonesianPhone(val))
          .refine(
            (normalized) => isValidIndonesianPhone(normalized),
            "Salah satu nomor WhatsApp manual tidak valid (gunakan 08xxx atau 628xxx)",
          ),
      )
      .max(30)
      .optional()
      .default([]),
    whatsappGroups: z
      .array(whatsappGroupTargetSchema)
      .max(5, "Maksimal 5 grup WhatsApp per sekali kirim demi keamanan akun.")
      .optional()
      .default([]),
    sessions: z
      .array(itinerarySessionSchema)
      .min(1, "Minimal harus ada 1 sesi acara")
      .max(15, "Maksimal 15 sesi dalam satu itinerary"),
  })
  .superRefine((data, ctx) => {
    if (data.mode !== "date" && (!data.senderName || data.senderName.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Nama pengirim wajib diisi untuk mode Acara & Kegiatan.",
        path: ["senderName"],
      });
    }
  });

export const monthlyAttendanceActionSchema = z.object({
  dateWib: z
    .string()
    .trim()
    .refine((val) => isValidYmdDate(val), "Format tanggal harus YYYY-MM-DD."),
  action: z.enum(["mark_attended", "mark_missed"]),
});
