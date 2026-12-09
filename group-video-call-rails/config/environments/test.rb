Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = ENV["CI"].present?
  config.consider_all_requests_local = true
  config.action_dispatch.show_exceptions = :rescuable
  # The CSRF check stays on in the tests: they send the token like the page does.
  config.action_controller.allow_forgery_protection = true
  config.active_support.deprecation = :stderr
  config.action_controller.raise_on_missing_callback_actions = true
end
