Rails.application.routes.draw do
  # One page for the teacher and the students. /?code=K7MQ2D fills in the code.
  root "pages#show"

  # 200 while the application is up; it does not touch Redis.
  get "healthz" => "rails/health#show", as: :rails_health_check

  # The endpoints the page calls. No Rails sessions or CSRF tokens: the visitor
  # is a random id in an HttpOnly, SameSite=Lax cookie (other sites cannot post
  # with it), and what it stands for stays in Rails.cache on the server.
  scope "api", module: "api", controller: "classes", defaults: { format: :json } do
    post "teacher"
    post "join"
    get "me"
    post "token"
    post "speak"
    post "end", action: :finish
    post "leave"
  end
end
