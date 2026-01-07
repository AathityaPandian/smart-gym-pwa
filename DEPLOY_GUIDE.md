# Deploying Smart Gym PWA to Netlify (for AppsGeyser)

## Method 1: Drag and Drop (Easiest)

1. **Go to:** https://app.netlify.com/drop
2. **Drag the `dist` folder** from `e:\management\smart-gym-pwa\dist`
3. **Drop it** on the website
4. **Wait** for upload to complete
5. **Get your URL** (e.g., `https://smart-gym-xyz.netlify.app`)
6. **Use this URL** in AppsGeyser

---

## Method 2: Using Netlify CLI

1. **Install Netlify CLI:**
   ```powershell
   npm install -g netlify-cli
   ```

2. **Login:**
   ```powershell
   netlify login
   ```

3. **Deploy:**
   ```powershell
   cd e:\management\smart-gym-pwa
   netlify deploy --prod --dir=dist
   ```

4. **Get your URL** from the output

---

## Method 3: GitHub + Netlify (Best for Updates)

1. **Create GitHub repo** and push your code
2. **Go to:** https://app.netlify.com/
3. **Click** "New site from Git"
4. **Connect GitHub** repo
5. **Deploy** automatically
6. **Get permanent URL**

---

## Important: Update Firebase Settings

After deployment, add your Netlify domain to Firebase:

1. **Firebase Console** → Authentication → Settings → Authorized domains
2. **Add:** `your-app.netlify.app`
3. **Save**

---

## Then Use AppsGeyser

Once deployed, use the Netlify URL in AppsGeyser:
- **Example:** `https://smart-gym-abc123.netlify.app`
