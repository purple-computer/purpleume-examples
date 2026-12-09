Rails.application.routes.draw do
  # The viewer's page: watching, raising a hand, the stage.
  root "pages#watch"
  # The host's page: the sign-in, going live, the OBS settings, hands and stage.
  get "host" => "pages#host"

  # 200 while the application is up; it does not touch Redis.
  get "healthz" => "rails/health#show", as: :rails_health_check

  # Under /api, without Rails sessions or CSRF tokens: the viewer is a random
  # id in a cookie (SameSite=Lax), the host a signed cookie (SameSite=Strict),
  # so other sites cannot post to these routes as either.
  scope "api", module: "api", defaults: { format: :json } do
    # The viewers.
    scope controller: "viewers" do
      post "join"
      post "token"
      post "hand"
      post "me"
      post "leave-stage", action: :leave_stage
    end

    # The host.
    scope "host", controller: "host", as: "host" do
      post "sign-in", action: :sign_in
      post "sign-out", action: :sign_out
      post "token"
      post "whip"
      post "stage"
      post "bring"
      post "send-back", action: :send_back
    end
  end
end
