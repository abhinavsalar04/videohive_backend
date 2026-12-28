import multer from "multer";

const storage = multer.diskStorage({
  destination: "./public/temp/", // as a string, multer creates the folder if missing
  filename: function (req, file, cb) {
    cb(null, file.originalname);
  },
});

export const upload = multer({ storage: storage });
