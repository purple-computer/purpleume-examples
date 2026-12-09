# Slots and bookings, kept in Rails.cache as plain hashes.
#
# Keys:
#   slots          every slot that has not ended long ago, by id
#   booking/<id>   a booking
#   stripe/<id>    a Stripe event id that was applied
#
# A booking is pending while the client is in Stripe Checkout and the slot is
# held for them; paid when a verified Stripe webhook says so (nothing else
# makes a booking paid); expired when the Checkout Session expired unpaid.
#
# Every change happens while holding one lock, a cache write that only one
# process can make (SET NX on Redis), so two clients can never hold the same slot.
class BookingStore
  class Busy < StandardError; end

  UUID = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/
  # How long slots and bookings are kept after they end.
  KEEP_MS = 7 * 24 * 3_600_000

  def self.id?(id)
    id.is_a?(String) && UUID.match?(id)
  end

  def initialize(cache)
    @cache = cache
  end

  # Adds a slot, unless it overlaps another one. Returns the slot or nil.
  def add_slot(start, minutes, price)
    locked do
      slots = all_slots
      slot = { "id" => SecureRandom.uuid, "start" => start, "end" => start + minutes * 60_000, "price" => price, "booking_id" => nil }
      next nil if slots.values.any? { |o| slot["start"] < o["end"] && o["start"] < slot["end"] }

      slots[slot["id"]] = slot
      save_slots(slots)
      slot
    end
  end

  # Removes a slot that nobody holds or paid for: :ok, :missing or :booked.
  def delete_slot(id, now)
    locked do
      slots = all_slots
      next :missing unless slots.key?(id)
      next :booked if Rules.holds_slot?(booking_of(slots[id]), now)

      slots.delete(id)
      save_slots(slots)
      :ok
    end
  end

  # [{ slot:, booking: }] for slots that end after from, earliest first.
  def slots(from)
    all_slots.values.select { |s| s["end"] > from }.sort_by { |s| s["start"] }.map { |s| { slot: s, booking: booking_of(s) } }
  end

  # Holds a free slot for a new pending booking. Returns the booking, :missing or :taken.
  def hold(slot_id, client_id, client_name, now)
    locked do
      slots = all_slots
      slot = slots[slot_id]
      next :missing if slot.nil? || slot["start"] <= now
      next :taken if Rules.holds_slot?(booking_of(slot), now)

      booking = {
        "id" => SecureRandom.uuid, "slot_id" => slot_id, "start" => slot["start"], "end" => slot["end"],
        "price" => slot["price"], "status" => "pending", "client_id" => client_id, "client_name" => client_name,
        "hold_until" => now + Rules::HOLD_MS, "checkout_session_id" => nil, "checkout_url" => nil,
        # A new room for each booking, made by the server.
        "room" => "consultation-#{SecureRandom.uuid}", "closed" => false
      }
      save(booking)
      slots[slot_id]["booking_id"] = booking["id"]
      save_slots(slots)
      booking
    end
  end

  def set_checkout(booking_id, session_id, url)
    locked do
      b = booking(booking_id)
      save(b.merge("checkout_session_id" => session_id, "checkout_url" => url)) if b
    end
  end

  def booking(id)
    b = self.class.id?(id) ? @cache.read("booking/#{id}") : nil
    b.is_a?(Hash) ? b : nil
  end

  # From the verified checkout.session.completed webhook only. Safe to call
  # twice. :conflict when someone else owns the slot by now (cannot happen
  # while the hold outlasts the Checkout Session; refund if it does).
  # Returns :paid, :already, :missing or :conflict.
  def mark_paid(booking_id, session_id, now)
    locked do
      b = booking(booking_id)
      next :missing if b.nil? || session_id.nil? || b["checkout_session_id"] != session_id
      next :already if b["status"] == "paid"

      slots = all_slots
      slot = slots[b["slot_id"]]
      owner = slot && booking_of(slot)
      next :conflict if slot.nil? || (owner && owner["id"] != b["id"] && Rules.holds_slot?(owner, now))

      save(b.merge("status" => "paid"))
      slots[b["slot_id"]]["booking_id"] = b["id"]
      save_slots(slots)
      :paid
    end
  end

  # A pending booking whose Checkout Session expired (or was never created:
  # nil): the slot is free again.
  def release(booking_id, session_id)
    locked do
      b = booking(booking_id)
      next if b.nil? || b["status"] != "pending" || b["checkout_session_id"] != session_id

      save(b.merge("status" => "expired"))
      slots = all_slots
      if slots.dig(b["slot_id"], "booking_id") == b["id"]
        slots[b["slot_id"]]["booking_id"] = nil
        save_slots(slots)
      end
    end
  end

  # Paid bookings that have ended and whose room is not closed yet.
  def due_to_close(now)
    all_slots.values.filter_map { |s| booking_of(s) }.select { |b| b["status"] == "paid" && !b["closed"] && b["end"] <= now }
  end

  def mark_closed(booking_id)
    locked do
      b = booking(booking_id)
      save(b.merge("closed" => true)) if b
    end
  end

  # Remembers a Stripe event id for a week. True when it was new.
  def first_time?(event_id)
    @cache.write("stripe/#{event_id}", true, unless_exist: true, expires_in: 7.days)
  end

  def forget(event_id)
    @cache.delete("stripe/#{event_id}")
  end

  private

  def booking_of(slot)
    slot["booking_id"] && booking(slot["booking_id"])
  end

  def all_slots
    @cache.read("slots") || {}
  end

  def save_slots(slots)
    # Slots that ended a week ago are dropped.
    keep = Rules.now - KEEP_MS
    @cache.write("slots", slots.select { |_, s| s["end"] > keep })
  end

  def save(booking)
    @cache.write("booking/#{booking["id"]}", booking, expires_in: ([booking["end"] - Rules.now, 0].max + KEEP_MS) / 1000)
  end

  def locked
    owner = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 3
    until @cache.write("lock", owner, unless_exist: true, expires_in: 5.seconds)
      raise Busy if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.05
    end
    begin
      yield
    ensure
      @cache.delete("lock") if @cache.read("lock") == owner
    end
  end
end
