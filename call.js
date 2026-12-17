'use strict';

(function () {
  var COMPANY_PHONE = '02191690904';
  var DEPT_INFO = {
    sales: { title: 'فروش', targetLabel: 'صف فروش', buttonText: 'برقراری تماس رایگان با فروش', dialKey: '1', directLabel: 'فروش؛ کلید ۱' },
    documents: { title: 'واحد مدارک', targetLabel: 'داخلی ۱۱۵', buttonText: 'برقراری تماس رایگان با واحد مدارک', dialKey: '2', directLabel: 'مدارک؛ کلید ۲' },
    delivery: { title: 'تحویل خودرو', targetLabel: 'داخلی ۱۱۶', buttonText: 'برقراری تماس رایگان با تحویل خودرو', dialKey: '3', directLabel: 'تحویل خودرو؛ کلید ۳' },
    finance: { title: 'واحد مالی', targetLabel: 'داخلی ۱۱۷', buttonText: 'برقراری تماس رایگان با واحد مالی', dialKey: '4', directLabel: 'مالی؛ کلید ۴' },
    legal: { title: 'واحد حقوقی', targetLabel: 'داخلی ۱۱۸', buttonText: 'برقراری تماس رایگان با واحد حقوقی', dialKey: '5', directLabel: 'حقوقی؛ کلید ۵' },
    ceo: { title: 'دفتر مدیرعامل', targetLabel: 'داخلی ۱۲۰', buttonText: 'برقراری تماس رایگان با دفتر مدیرعامل', dialKey: '6', directLabel: 'دفتر مدیرعامل؛ کلید ۶' },
    voicemail: { title: 'صندوق پیام', targetLabel: 'کلید ۷', buttonText: 'درخواست اتصال به صندوق پیام', dialKey: '7', directLabel: 'صندوق پیام؛ کلید ۷' },
    operator: { title: 'اپراتور انسانی', targetLabel: 'داخلی ۱۱۰', buttonText: 'برقراری تماس رایگان با اپراتور', dialKey: '0', directLabel: 'اپراتور؛ کلید ۰' }
  };

  function toEnDigits(value) {
    var fa = '۰۱۲۳۴۵۶۷۸۹';
    var ar = '٠١٢٣٤٥٦٧٨٩';
    return String(value || '').replace(/[۰-۹٠-٩]/g, function (digit) {
      var index = fa.indexOf(digit);
      return String(index >= 0 ? index : ar.indexOf(digit));
    });
  }

  function init() {
    var form = document.getElementById('call-form');
    if (!form) return;

    var phoneInput = document.getElementById('call-phone');
    var submitBtn = document.getElementById('call-submit-btn');
    var btnLabel = document.getElementById('call-btn-label');
    var alertBox = document.getElementById('call-alert');
    var directLink = document.getElementById('call-direct-selected');
    var directLabel = document.getElementById('call-direct-label');
    var voicemailNote = document.getElementById('call-voicemail-note');
    var deptCards = Array.prototype.slice.call(document.querySelectorAll('.call-dept-card'));
    var currentDept = 'sales';
    var resetTimer = null;

    function infoFor(dept) {
      return DEPT_INFO[dept] || DEPT_INFO.sales;
    }

    function updateLabels() {
      var info = infoFor(currentDept);
      btnLabel.textContent = info.buttonText;
      directLabel.textContent = info.directLabel;
      directLink.href = 'tel:' + COMPANY_PHONE + ',' + info.dialKey;
      directLink.setAttribute('aria-label', 'تماس با ' + info.title + '؛ ' + info.directLabel);
    }

    function clearAlert() {
      alertBox.className = 'call-alert';
      alertBox.textContent = '';
      alertBox.hidden = true;
    }

    function selectDept(deptName, focusCard) {
      if (!DEPT_INFO[deptName]) return;
      currentDept = deptName;
      deptCards.forEach(function (card) {
        var selected = card.getAttribute('data-dept') === deptName;
        card.classList.toggle('selected', selected);
        card.setAttribute('aria-checked', selected ? 'true' : 'false');
        card.tabIndex = selected ? 0 : -1;
        if (selected && focusCard) card.focus();
      });
      if (resetTimer) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
      submitBtn.disabled = false;
      form.hidden = deptName === 'voicemail';
      voicemailNote.hidden = deptName !== 'voicemail';
      clearAlert();
      updateLabels();
    }

    deptCards.forEach(function (card, index) {
      card.addEventListener('click', function () {
        selectDept(card.getAttribute('data-dept'), false);
      });
      card.addEventListener('keydown', function (event) {
        var nextIndex;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectDept(card.getAttribute('data-dept'), false);
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
          event.preventDefault();
          nextIndex = (index + 1) % deptCards.length;
          selectDept(deptCards[nextIndex].getAttribute('data-dept'), true);
        } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
          event.preventDefault();
          nextIndex = (index - 1 + deptCards.length) % deptCards.length;
          selectDept(deptCards[nextIndex].getAttribute('data-dept'), true);
        }
      });
    });

    phoneInput.addEventListener('input', function () {
      this.value = toEnDigits(this.value).replace(/\D/g, '').slice(0, 11);
    });

    function showAlert(type, text) {
      alertBox.className = 'call-alert ' + type;
      alertBox.textContent = text;
      alertBox.hidden = false;
      alertBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      clearAlert();
      var phone = toEnDigits(phoneInput.value).trim();
      if (!/^09\d{9}$/.test(phone)) {
        showAlert('error', 'لطفاً شماره موبایل معتبر ۱۱ رقمی وارد فرمایید؛ برای مثال 09121234567.');
        phoneInput.focus();
        return;
      }

      var info = infoFor(currentDept);
      submitBtn.disabled = true;
      btnLabel.textContent = 'در حال ارتباط با ' + info.targetLabel + '...';

      fetch('/api/callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phone, department: currentDept })
      }).then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (!response.ok) throw new Error(data.error || 'خطا در ثبت درخواست تماس.');
          return data;
        });
      }).then(function (data) {
        showAlert('success', data.message || 'درخواست شما ثبت شد. تا لحظاتی دیگر تلفن شما زنگ می‌خورد.');
        btnLabel.textContent = 'درخواست تماس ثبت شد ✓';
        phoneInput.value = '';
        resetTimer = setTimeout(function () {
          submitBtn.disabled = false;
          resetTimer = null;
          updateLabels();
        }, 6000);
      }).catch(function (error) {
        var suffix = currentDept === 'voicemail'
          ? ' برای صندوق پیام با ۰۲۱۹۱۶۹۰۹۰۴ تماس بگیرید و کلید ۷ را وارد کنید.'
          : ' لطفاً از گزینه‌ی تماس مستقیم همین صفحه استفاده کنید.';
        showAlert('error', (error.message || 'برقراری تماس انجام نشد.') + suffix);
        submitBtn.disabled = false;
        updateLabels();
      });
    });

    updateLabels();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
