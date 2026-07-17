# Khmer Voice Notification Files

Generated Khmer audio files are stored here. The app plays the `.ogg` files first, then falls back to `notification.ogg` if a browser blocks or cannot load the voice file.

The current `.ogg` files are converted through the RVC voice model `sound/រតន_male.pth`.

- `/static/audio/customer-delivery-arrived-km.ogg`
  - Text: `អ្នកដឹកបានមកដល់ហើយ!`
  - Used by: Customer when delivery is delivered/completed.
  - RVC WAV source: `/static/audio/customer-delivery-arrived-km.wav`

- `/static/audio/restaurant-new-order-km.ogg`
  - Text: `មានការបញ្ជាទិញថ្មី!`
  - Used by: Restaurant/Admin when a new order arrives.
  - RVC WAV source: `/static/audio/restaurant-new-order-km.wav`

- `/static/audio/restaurant-no-delivery-km.ogg`
  - Text: `មិនទាន់មានអ្នកដឹកទទួលអូឌ័រទេ! សូមពិនិត្យមើល។`
  - Used by: Restaurant/Admin when no delivery staff accepted after 50 seconds.
  - RVC WAV source: `/static/audio/restaurant-no-delivery-km.wav`

- `/static/audio/delivery-order-ready-km.ogg`
  - Text: `មានអូឌ័រថ្មីសម្រាប់ដឹក! សូមចូលមើល។`
  - Used by: Delivery when restaurant sends an order to delivery.
  - RVC WAV source: `/static/audio/delivery-order-ready-km.wav`
