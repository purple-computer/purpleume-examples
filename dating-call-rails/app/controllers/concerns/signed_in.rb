# A stand-in for your sign-in: the user id is in the session, and anyone can
# sign in as anyone. In your application, use your own authentication
# (Rails 8's `bin/rails generate authentication`, Devise) and take the id
# from Current.user.
module SignedIn
  extend ActiveSupport::Concern

  included do
    before_action :require_user
  end

  private

  def current_user
    id = session[:user]
    Members.exists?(id) ? id : nil
  end

  def require_user
    render json: { error: "not signed in" }, status: :unauthorized unless current_user
  end

  # At most `to` requests of this kind per user in `within`, from the Rails 8
  # rate limiter (it counts in Rails.cache).
  class_methods do
    def limit_per_user(to:, within:, **options)
      rate_limit to: to, within: within, by: -> { current_user }, name: "user-#{to}-#{within.to_i}",
                 with: -> { render json: { error: "too many requests, slow down" }, status: :too_many_requests },
                 **options
    end
  end
end
