# GET /healthz: 200 while the application is up. It does not touch Redis.
class HealthController < ActionController::Base
  def show = render(plain: "ok")
end
