const express = require('express');
const router = express.Router();
const { register, login, changePassword } = require('../controllers/authController');
const { verifyTokenAllowPasswordChange } = require('../middleware/authMiddleware');
const validate = require('../middleware/validate');
const schemas = require('../middleware/schemas');

if (require('../config/db').showcase) {
    const signup = schemas.register.pick({ email: true, password: true });
    router.post('/demo', validate(signup), (req, res) => register(req, res, true));
}
router.post('/register', validate(schemas.register), (req, res) => register(req, res));
router.post('/login', validate(schemas.login), login);
router.post('/change-password', verifyTokenAllowPasswordChange, validate(schemas.changePassword), changePassword);

module.exports = router;
