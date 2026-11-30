// An in-memory CourierDb for the tests. It follows the rules of the SQL functions in
// 20261123000000_couriers.sql (who may claim, what attach and clear do, which moves are allowed).
import {
  type AccountInput,
  type AccountPatch,
  type AttachInput,
  type CourierAccount,
  type CourierDb,
  type CourierOrder,
} from "../store.ts";
import { CourierError, type CourierProvider } from "../types.ts";

const FLOW: Record<string, string[]> = {
  needs_review: ["pending", "cancelled"],
  pending: ["confirmed", "cancelled"],
  confirmed: ["booked", "in_transit", "delivered", "cancelled"],
  booked: ["in_transit", "delivered", "cancelled", "returned"],
  in_transit: ["delivered", "cancelled", "returned"],
  delivered: ["returned"],
};

export interface MemoryEvent {
  orderId: string;
  kind: "status" | "courier";
  from: string | null;
  to: string | null;
  note: string;
}

export class MemoryCourierDb implements CourierDb {
  accounts: CourierAccount[] = [];
  secrets = new Map<string, string>();
  orders = new Map<string, CourierOrder>();
  events: MemoryEvent[] = [];
  /** Orders that gave their stock back (cancel or return). */
  stockReturned: string[] = [];
  private nextId = 1;
  /** Makes the next attach fail, to test a parcel that could not be saved. */
  failNextAttach = false;
  now = () => new Date();

  addOrder(partial: Partial<CourierOrder> & { id: string; shopId: string }): CourierOrder {
    const order: CourierOrder = {
      orderNo: 12,
      status: "confirmed",
      source: "messenger",
      customerName: "Karim Rahman",
      customerPhone: "+8801811223344",
      customerAddress: "House 5, Road 3, Banani, Dhaka",
      lines: [{ name: "Cotton Panjabi", variant: "M", quantity: 2 }],
      subtotal: 2400,
      discount: 0,
      total: 2500,
      courierProvider: null,
      consignmentId: null,
      trackingCode: null,
      courierStatus: null,
      courierStatusLabel: null,
      courierCod: null,
      courierWeightGrams: null,
      bookedAt: null,
      syncedAt: null,
      attempts: 0,
      ...partial,
    };
    this.orders.set(order.id, order);
    return order;
  }

  order(id: string): CourierOrder {
    const found = this.orders.get(id);
    if (!found) throw new Error(`no order ${id}`);
    return found;
  }

  async listAccounts(shopId: string): Promise<CourierAccount[]> {
    return this.accounts.filter((a) => a.shopId === shopId);
  }

  async getAccount(shopId: string, provider: CourierProvider): Promise<CourierAccount | null> {
    return this.accounts.find((a) => a.shopId === shopId && a.provider === provider) ?? null;
  }

  async getSecret(accountId: string): Promise<string | null> {
    return this.secrets.get(accountId) ?? null;
  }

  async saveAccount(input: AccountInput): Promise<CourierAccount> {
    const existing = this.accounts.find((a) => a.shopId === input.shopId && a.provider === input.provider);
    const account: CourierAccount = {
      id: existing?.id ?? `acc-${this.nextId++}`,
      shopId: input.shopId,
      provider: input.provider,
      status: "connected",
      sandbox: input.sandbox,
      verified: input.verified,
      label: input.label,
      storeId: input.storeId,
      storeName: input.storeName,
      defaultWeightGrams: input.defaultWeightGrams,
      lastError: null,
      connectedAt: this.now().toISOString(),
    };
    this.accounts = existing ? this.accounts.map((a) => (a.id === existing.id ? account : a)) : [...this.accounts, account];
    return account;
  }

  async saveSecret(accountId: string, ciphertext: string): Promise<void> {
    this.secrets.set(accountId, ciphertext);
  }

  async updateAccount(accountId: string, patch: AccountPatch): Promise<void> {
    this.accounts = this.accounts.map((a) => (a.id === accountId ? { ...a, ...patch } as CourierAccount : a));
  }

  async deleteAccount(accountId: string): Promise<void> {
    this.accounts = this.accounts.filter((a) => a.id !== accountId);
    this.secrets.delete(accountId);
  }

  async getOrder(shopId: string, orderId: string): Promise<CourierOrder | null> {
    const order = this.orders.get(orderId);
    return order && order.shopId === shopId ? { ...order } : null;
  }

  async claim(shopId: string, orderId: string, provider: CourierProvider): Promise<CourierOrder> {
    const order = this.orders.get(orderId);
    if (!order || order.shopId !== shopId) throw new CourierError("rejected", "Order not found.");
    if (order.source === "playground") throw new CourierError("rejected", "This order came from the test chat.");
    if (order.status !== "confirmed") {
      throw new CourierError("rejected", `Only a confirmed order can be booked. This one is "${order.status}".`);
    }
    if (order.consignmentId !== null) throw new CourierError("rejected", "A parcel is already booked for this order.");
    if (
      order.courierStatus === "booking" && order.syncedAt !== null &&
      Date.parse(order.syncedAt) > this.now().getTime() - 5 * 60_000
    ) {
      throw new CourierError("rejected", "A booking for this order is already running.");
    }
    order.courierProvider = provider;
    order.courierStatus = "booking";
    order.courierStatusLabel = "Booking";
    order.syncedAt = this.now().toISOString();
    return { ...order };
  }

  async release(orderId: string): Promise<void> {
    const order = this.order(orderId);
    if (order.courierStatus === "booking" && order.consignmentId === null) {
      order.courierProvider = null;
      order.courierStatus = null;
      order.courierStatusLabel = null;
      order.syncedAt = null;
    }
  }

  async attach(orderId: string, input: AttachInput): Promise<CourierOrder> {
    if (this.failNextAttach) {
      this.failNextAttach = false;
      throw new Error("database down");
    }
    const order = this.order(orderId);
    if (order.courierStatus !== "booking" || order.courierProvider !== input.provider) {
      throw new Error("The booking of this order is no longer open.");
    }
    order.consignmentId = input.consignmentId;
    order.trackingCode = input.trackingCode;
    order.courierStatus = input.statusRaw;
    order.courierStatusLabel = input.statusLabel;
    order.courierCod = input.cod;
    order.courierWeightGrams = input.weightGrams;
    order.bookedAt = this.now().toISOString();
    order.syncedAt = this.now().toISOString();
    order.attempts += 1;
    await this.applyStatus(orderId, "booked", `Parcel booked with ${input.provider}.`);
    this.events.push({ orderId, kind: "courier", from: null, to: null, note: `Booked with ${input.provider}.` });
    return { ...order };
  }

  async clear(orderId: string, note: string): Promise<CourierOrder> {
    const order = this.order(orderId);
    if (order.consignmentId === null) throw new CourierError("rejected", "There is no parcel on this order.");
    if (order.status !== "booked") throw new CourierError("rejected", "Only a parcel that has not been picked up can be cancelled.");
    this.events.push({ orderId, kind: "status", from: "booked", to: "confirmed", note });
    order.status = "confirmed";
    order.courierProvider = null;
    order.consignmentId = null;
    order.trackingCode = null;
    order.courierStatus = null;
    order.courierStatusLabel = null;
    order.courierCod = null;
    order.courierWeightGrams = null;
    order.bookedAt = null;
    order.syncedAt = null;
    return { ...order };
  }

  async recordStatus(orderId: string, raw: string | null, label: string | null): Promise<boolean> {
    const order = this.order(orderId);
    if (order.consignmentId === null) return false;
    const changed = raw !== null && raw.trim() !== "" && order.courierStatus !== raw;
    order.syncedAt = this.now().toISOString();
    if (changed) {
      order.courierStatus = raw;
      order.courierStatusLabel = label ?? raw;
      this.events.push({ orderId, kind: "courier", from: null, to: null, note: label ?? raw });
    }
    return changed;
  }

  async applyStatus(orderId: string, status: string, note: string): Promise<"moved" | "skipped"> {
    const order = this.order(orderId);
    if (order.status === status || !(FLOW[order.status] ?? []).includes(status)) return "skipped";
    if (status === "cancelled" || status === "returned") this.stockReturned.push(orderId);
    this.events.push({ orderId, kind: "status", from: order.status, to: status, note });
    order.status = status;
    return "moved";
  }

  async dueParcels(limit: number, checkedBefore: string, bookedAfter: string): Promise<CourierOrder[]> {
    return [...this.orders.values()]
      .filter((o) =>
        o.consignmentId !== null && ["booked", "in_transit"].includes(o.status) && o.bookedAt !== null &&
        o.bookedAt > bookedAfter && (o.syncedAt === null || o.syncedAt < checkedBefore)
      )
      .sort((a, b) => (a.syncedAt ?? "").localeCompare(b.syncedAt ?? ""))
      .slice(0, limit)
      .map((o) => ({ ...o }));
  }
}
