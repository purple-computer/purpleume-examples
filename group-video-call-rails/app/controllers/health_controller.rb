# GET /healthz: 200 while the application is up.
class HealthController < ActionController::Base
  def show = render(plain: "ok")
end
