MULTIPLAYER SERVER
==================
Keep these files together:  server.js, package.json, public/index.html (the game)

A) SAME WI-FI (quickest test)
 1. Install Node.js (the LTS version) from nodejs.org
 2. Unzip this folder.
 3. Windows: double-click start-windows.bat
    Mac/Linux: open a terminal in the folder and type:  node server.js
 4. Leave that window open. You open http://localhost:3000
    Friends on your Wi-Fi open the "Same Wi-Fi" address printed in the window.
 5. Multiplayer > Create room. Friends type the 4 digit code and press Join.
    Leave the Server box empty.

B) FRIENDS ANYWHERE (free hosting on Render)
 1. Make a free account at github.com and create a PRIVATE repository.
 2. Upload server.js, package.json and the public folder (with index.html inside it).
 3. Make a free account at render.com. New > Web Service > pick that repository.
 4. Runtime: Node.  Build command: npm install  Start command: node server.js
    Instance type: Free.
 5. When it says it is live, send friends the https://....onrender.com link.
    Everyone opens the link, then one person creates a room.
 Note: a free server sleeps after 15 minutes with no traffic and takes about a
 minute to wake up. Open the link and wait before creating a room.

Using the HTML file by itself (not from the server's link): type the server's
address into the Server box on the Multiplayer screen.

ADMIN (optional): to let the admin panel affect other players, set an
environment variable ADMIN_PASSWORD on the server to your admin password.
