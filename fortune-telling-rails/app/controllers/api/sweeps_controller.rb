# GET /api/cron/sweep: ends readings whose minutes are used up or whose room
# stayed empty, and charges ended ones. For a platform's cron job; the app
# also sweeps by itself every 10 seconds (config/initializers/sweep_loop.rb).
#
# With CRON_SECRET set, only "Authorization: Bearer <CRON_SECRET>" is
# accepted. Without it anyone may call it, within the rate limit: it only
# does what the sweep would do on its next round anyway.
class Api::SweepsController < ActionController::Base
  rate_limit to: 10, within: 1.minute, by: -> { request.remote_ip },
             with: -> { render json: { error: "too many requests, slow down" }, status: :too_many_requests }

  def show
    secret = Rails.configuration.x.reading.cron_secret
    given = request.headers["Authorization"].to_s
    if secret.present? && !ActiveSupport::SecurityUtils.secure_compare(given, "Bearer #{secret}")
      return render(json: { error: "unauthorized" }, status: :unauthorized)
    end

    render json: { done: Sweeper.new.sweep((Time.now.to_f * 1000).to_i) }
  end
end
