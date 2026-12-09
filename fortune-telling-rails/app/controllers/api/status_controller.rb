# GET /api/status: what the start page shows. Whether the reader is
# available, the price of a minute and the lengths a client can buy.
class Api::StatusController < ApplicationController
  include ClientIdentity
  include RateLimits
  limit "status", 120, 1.minute

  def show
    render json: {
      readerAvailable: Readings.store.reader_available_until > now_ms,
      pricePerMinute: Api::ReadingsController.price_per_minute,
      currency: Payments.currency,
      choices: Billing::MINUTE_CHOICES
    }
  end
end
