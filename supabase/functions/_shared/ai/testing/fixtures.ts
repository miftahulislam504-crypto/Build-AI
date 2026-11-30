// A small shop used by unit tests. The eval harness has a bigger one (eval/fixture.ts).
import type { ItemRecord, ShopContext } from "../types.ts";
import { MemoryDb } from "./memory_db.ts";

export const TEST_SHOP: ShopContext = {
  id: "00000000-0000-4000-8000-0000000000aa",
  ownerId: "00000000-0000-4000-8000-0000000000bb",
  name: "Rongdhonu",
  businessType: "fashion",
  timezone: "Asia/Dhaka",
  replyLanguage: "bn",
  orderFields: ["name", "phone", "address"],
  deliveryCharge: 60,
  paymentMethods: ["cod", "bkash"],
  officeOpen: "10:00",
  officeClose: "21:00",
  planId: "growth",
  aiState: "active",
  useEmoji: false,
  notifyNewOrders: true,
  notifyOwnerQuestions: true,
  notifyLimit: true,
};

export const PANJABI_ID = "10000000-0000-4000-8000-000000000001";
export const GENJI_ID = "10000000-0000-4000-8000-000000000002";

export const TEST_ITEMS: ItemRecord[] = [
  {
    id: PANJABI_ID,
    name: "Cotton Panjabi",
    type: "product",
    category: "Fashion",
    description: "Soft cotton panjabi",
    price: 1450,
    stock: 5,
    variants: [
      { name: "M", stock: 2 },
      { name: "L", stock: 3 },
    ],
    attributes: {},
    hasImages: false,
  },
  {
    id: GENJI_ID,
    name: "গেঞ্জি",
    type: "product",
    category: "Fashion",
    description: "Basic round neck genji",
    price: 450,
    stock: 0,
    variants: [],
    attributes: {},
    hasImages: false,
  },
];

export function makeDb(over: Partial<{ shop: Partial<ShopContext>; dailyLimit: number | null; credits: number }> = {}): MemoryDb {
  return new MemoryDb({
    shop: { ...TEST_SHOP, ...(over.shop ?? {}) },
    items: TEST_ITEMS,
    knowledge: [{ question: "Delivery time", answer: "Dhaka 1-2 days, outside Dhaka 3-5 days" }],
    dailyLimit: over.dailyLimit === undefined ? 100 : over.dailyLimit,
    credits: over.credits ?? 0,
  });
}
