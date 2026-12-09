# The files other sites load: the widget and the browser SDK. Both answer
# with Access-Control-Allow-Origin: *, because the widget is on other sites.
class WidgetController < ActionController::Base
  WIDGET = Rails.root.join("app/widget/widget.js")
  # @purpleume/rtc 0.1.0-beta.4, the npm package's dist/index.js: one ES
  # module without imports, the same file the console's import map pins.
  SDK = Rails.root.join("vendor/javascript/@purpleume--rtc.js")

  # Rails refuses to answer a <script> from another site with JavaScript
  # (its cross-origin JavaScript check). Serving these to other sites is the point.
  skip_forgery_protection

  # GET /widget.js: a plain script, no build step.
  def widget = send_script(WIDGET)

  # GET /widget/rtc.js: the widget imports it only when the visitor starts a call.
  def sdk = send_script(SDK)

  private

  def send_script(path)
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Cache-Control"] = "public, max-age=300"
    send_file path, type: "text/javascript; charset=utf-8", disposition: "inline"
  end
end
