# GET /healthz: 200 while the app is up. It does not touch Redis or purpleUMe.
class HealthController < ActionController::Base
  def show = render(plain: "ok")
end
